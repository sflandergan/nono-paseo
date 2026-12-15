import { chmod, mkdir, rm } from "node:fs/promises";
import {
  createServer,
  STATUS_CODES,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Socket } from "node:net";
import { dirname } from "node:path";
import type { Duplex } from "node:stream";
import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import type { DockerApiVersion } from "./docker-api-version.ts";
import {
  collectBody,
  parseJsonOrNull,
  type DockerApiVersionLookup,
  type DockerDaemonClient,
} from "./docker-daemon-client.ts";
import { resolveDockerObjectReferences } from "./docker-object-resolution.ts";
import type {
  Allow,
  Deny,
  DockerRequestToForward,
} from "./request-policy/docker-policy-decision.ts";
import {
  judgeDockerRequest,
  matchDockerRoute,
  MAX_STRICT_JSON_BODY_BYTES,
  readDockerRequest,
} from "./request-policy/docker-request-policy.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DaemonResponseHandling,
  DockerRequestBody,
  MatchedRoute,
  ParsedDockerRequest,
} from "./request-policy/docker-route-policy.ts";
import type { ResolvedDockerObjects } from "./request-policy/resolved-docker-objects.ts";
import type { VolumeName } from "./volume-name.ts";
import { describeError } from "../error-description.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

const PROXY_DIRECTORY_MODE = 0o700;
const PROXY_SOCKET_MODE = 0o600;
const BUFFERED_RESPONSE_LIMIT_BYTES = 32 * 1_048_576;
const REFUSAL_STATUS = { forbidden: 403, malformed: 400, "not-found": 404 } as const;

/** Headers that describe one connection and are never copied between connections. */
const HOP_BY_HOP_HEADERS: readonly string[] = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/** What the Docker daemon proxy needs to mediate one agent's Docker access. */
export interface DockerDaemonProxyOptions {
  /** Unix socket the sandboxed Docker client connects to. */
  readonly socketPath: UnixSocketPath;
  /** The host's Docker daemon, which receives every allowed request. */
  readonly daemon: DockerDaemonClient;
  /** The agent's Docker objects; the proxy adds and removes them as the daemon confirms. */
  readonly objects: AgentDockerObjects;
  /** Receives warnings about failed requests and streams. */
  readonly logger: DockerAccessLogger;
}

/** One started Docker daemon proxy. */
export interface DockerDaemonProxy {
  readonly socketPath: UnixSocketPath;
  /** Stops listening and ends open connections. Safe to call more than once. */
  close(): Promise<void>;
}

interface DockerProxyContext {
  readonly daemon: DockerDaemonClient;
  readonly objects: AgentDockerObjects;
  readonly logger: DockerAccessLogger;
  /** The daemon's API version once a lookup succeeds; `null` retries it on the next request. */
  knownApiVersion: DockerApiVersion | null;
}

/** The proxy's answer without the daemon. */
interface ProxyRefusal {
  readonly kind: "refusal";
  readonly status: number;
  readonly message: string;
}

/** An allowed request in flight to the daemon, with what its route's response handling inspects. */
interface InFlightRequest {
  /** The allowed request the proxy forwards; its body already carries generated volume names. */
  readonly allowed: Allow;
  readonly request: ParsedDockerRequest;
  readonly resolved: ResolvedDockerObjects;
  readonly daemonApiVersion: DockerApiVersion;
  readonly reservedVolumeNames: readonly VolumeName[];
}

type ProxyOutcome = ProxyRefusal | ({ readonly kind: "forward" } & InFlightRequest);

/**
 * Starts the agent's Docker daemon proxy; replaces a stale socket file and makes the socket
 * private to the user.
 */
export async function startDockerDaemonProxy(
  options: DockerDaemonProxyOptions,
): Promise<DockerDaemonProxy> {
  await mkdir(dirname(options.socketPath), { recursive: true, mode: PROXY_DIRECTORY_MODE });
  await rm(options.socketPath, { force: true });
  const context = proxyContext(options);
  const sockets = new Set<Duplex>();
  const server = createServer((req, res) => {
    handleRequest(req, res, context).catch((error: unknown) => failRequest(res, context, error));
  });
  server.on("connection", (socket: Socket) => track(sockets, socket));
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    track(sockets, socket);
    handleUpgrade(req, socket, head, context).catch((error: unknown) =>
      failUpgrade(socket, context, error),
    );
  });
  await listen(server, options.socketPath);
  await chmod(options.socketPath, PROXY_SOCKET_MODE);
  return { socketPath: options.socketPath, close: () => closeServer(server, sockets) };
}

function proxyContext(options: DockerDaemonProxyOptions): DockerProxyContext {
  return {
    daemon: options.daemon,
    objects: options.objects,
    logger: options.logger,
    knownApiVersion: null,
  };
}

/** Reads the daemon's API version once; a failed lookup is retried by the next request. */
async function daemonApiVersionOf(context: DockerProxyContext): Promise<DockerApiVersionLookup> {
  if (context.knownApiVersion !== null) {
    return { version: context.knownApiVersion, reason: null };
  }
  const lookup = await context.daemon.newestApiVersion();
  if (lookup.version !== null) context.knownApiVersion = lookup.version;
  return lookup;
}

/** Reads the daemon version, then reads, resolves, and judges the request. */
async function decideIncoming(
  matched: MatchedRoute,
  query: URLSearchParams,
  bodyText: string | null,
  context: DockerProxyContext,
): Promise<ProxyOutcome> {
  const versionLookup = await daemonApiVersionOf(context);
  if (versionLookup.version === null) return unreachable(context, versionLookup.reason);
  const daemonApiVersion = versionLookup.version;
  const parsed = readDockerRequest(matched, { query, bodyText, daemonApiVersion });
  if ("outcome" in parsed) return refusal(parsed);
  const resolution = await resolveDockerObjectReferences(context.daemon, parsed.references);
  if (!resolution.reachable) return unreachable(context, resolution.reason);
  const judged = judgeDockerRequest(parsed, context.objects.snapshot(), resolution.resolved);
  if (judged.outcome !== "allow") return refusal(judged);
  const completed = reserveAnonymousVolumeNames(judged, context.objects);
  return {
    kind: "forward",
    allowed: completed.allowed,
    request: parsed,
    resolved: resolution.resolved,
    daemonApiVersion,
    reservedVolumeNames: completed.reservedVolumeNames,
  };
}

/** Reserves the anonymous volume names the allowed body needs and completes the body. */
function reserveAnonymousVolumeNames(
  allowed: Allow,
  objects: AgentDockerObjects,
): { readonly allowed: Allow; readonly reservedVolumeNames: readonly VolumeName[] } {
  const body = allowed.request.body;
  if (body === null || typeof body === "string") {
    return { allowed, reservedVolumeNames: [] };
  }
  const reservedVolumeNames: VolumeName[] = [];
  const completedBody = body.complete(() => {
    const name = objects.reserveAnonymousVolumeName();
    reservedVolumeNames.push(name);
    return name;
  });
  return {
    allowed: {
      ...allowed,
      request: { ...allowed.request, body: completedBody },
    },
    reservedVolumeNames,
  };
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: DockerProxyContext,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const matched = matchDockerRoute(method, url.pathname);
  if ("outcome" in matched) {
    req.resume();
    return sendRefusal(res, refusal(matched));
  }
  const bodyKind = matched.policy.requestBody.kind;
  let bodyText: string | null = null;
  if (bodyKind === "json") {
    bodyText = await readStrictJsonBody(req);
    if (bodyText === null) {
      return sendRefusal(res, {
        kind: "refusal",
        status: 400,
        message: "nono-paseo: request body exceeds the 1 MiB strict-JSON body limit",
      });
    }
  } else if (bodyKind === "none") {
    req.resume();
  }
  const outcome = await decideIncoming(
    matched,
    url.searchParams,
    bodyText === "" ? null : bodyText,
    context,
  );
  if (outcome.kind === "forward") return forwardRequest(req, res, outcome, bodyKind, context);
  if (bodyKind === "stream") req.resume();
  sendRefusal(res, outcome);
}

/** Reads a strict-JSON request body as bytes; `null` when it exceeds the limit (the rest is drained). */
async function readStrictJsonBodyBytes(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total <= MAX_STRICT_JSON_BODY_BYTES) chunks.push(buffer);
  }
  return total > MAX_STRICT_JSON_BODY_BYTES ? null : Buffer.concat(chunks);
}

/** Reads a strict-JSON request body; `null` when it exceeds the limit (the rest is drained, not kept). */
async function readStrictJsonBody(req: IncomingMessage): Promise<string | null> {
  const body = await readStrictJsonBodyBytes(req);
  return body === null ? null : body.toString("utf8");
}

/**
 * Sends an allowed request to the daemon.
 *
 * The body is re-serialised from what the Docker request policy checked, so the daemon receives
 * exactly the request the policy allowed. A stream body is piped instead: build contexts and
 * archives are not JSON and the policy does not inspect them.
 */
function forwardRequest(
  req: IncomingMessage,
  res: ServerResponse,
  inFlight: InFlightRequest,
  bodyKind: DockerRequestBody["kind"],
  context: DockerProxyContext,
): void {
  const body = forwardedBodyText(inFlight.allowed.request);
  const daemonRequest = context.daemon.forward({
    method: req.method ?? "GET",
    path: forwardTarget(inFlight.allowed.request),
    headers: forwardRequestHeaders(req.headers, body, {
      upgrade: false,
      streamBody: bodyKind === "stream",
    }),
  });
  daemonRequest.on("error", (error) => failRequest(res, context, error));
  daemonRequest.on("response", (daemonResponse) => {
    relayResponse(daemonResponse, res, inFlight, context).catch((error: unknown) =>
      failRequest(res, context, error),
    );
  });
  if (body !== null) daemonRequest.end(body);
  else if (bodyKind === "stream") req.pipe(daemonRequest);
  else daemonRequest.end();
}

/**
 * Buffered routes are saved and handled before the reply; others are piped.
 *
 * A route is buffered when its `daemonResponse` shapes the body or records object changes.
 */
async function relayResponse(
  daemonResponse: IncomingMessage,
  res: ServerResponse,
  inFlight: InFlightRequest,
  context: DockerProxyContext,
): Promise<void> {
  const status = daemonResponse.statusCode ?? 502;
  const handling = inFlight.request.matched.policy.daemonResponse;
  const responseContext = daemonResponseContext(inFlight);
  const headers = replyHeaders(daemonResponse.headers, handling, responseContext);
  if (handling?.body === undefined && handling?.changes === undefined) {
    res.writeHead(status, headers);
    // A held response (for example `POST /containers/{id}/wait`) sends its headers long before its
    // body; without flushing, Node holds them until the first body chunk and the client deadlocks.
    res.flushHeaders();
    daemonResponse.pipe(res);
    return;
  }
  const text = await collectReplyBody(daemonResponse, status, inFlight, context);
  const json = parseJsonOrNull(text);
  await recordReplyChanges(status, text, json, inFlight, context);
  const shaped =
    handling?.body === undefined
      ? json
      : handling.body(json, context.objects.snapshot(), responseContext);
  const body = json === null ? text : JSON.stringify(shaped);
  res.writeHead(status, { ...headers, "content-length": Buffer.byteLength(body, "utf8") });
  res.end(body);
}

function daemonResponseContext(inFlight: InFlightRequest): DaemonResponseContext {
  return {
    request: inFlight.request,
    resolved: inFlight.resolved,
    daemonApiVersion: inFlight.daemonApiVersion,
    reservedVolumeNames: inFlight.reservedVolumeNames,
  };
}

/**
 * Collects a buffered reply. When a 2xx reply on a route with object changes cannot be read, it
 * records every change that does not need the reply before leaving a warning and reporting the
 * failure.
 */
async function collectReplyBody(
  daemonResponse: IncomingMessage,
  status: number,
  inFlight: InFlightRequest,
  context: DockerProxyContext,
): Promise<string> {
  try {
    return await collectBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES);
  } catch (error: unknown) {
    const changes = inFlight.request.matched.policy.daemonResponse?.changes;
    if (status >= 200 && status < 300 && changes !== undefined) {
      await applyObjectChanges(changes(null, daemonResponseContext(inFlight)), context.objects);
      warnReplyNotRecorded(
        inFlight,
        context,
        status,
        `its reply could not be read (${describeError(error)})`,
      );
    }
    throw error;
  }
}

/** Applies a 2xx reply's object changes, warning when a non-empty reply was not JSON. */
async function recordReplyChanges(
  status: number,
  text: string,
  json: unknown,
  inFlight: InFlightRequest,
  context: DockerProxyContext,
): Promise<void> {
  const changes = inFlight.request.matched.policy.daemonResponse?.changes;
  if (status < 200 || status >= 300 || changes === undefined) return;
  if (json === null && text !== "") {
    warnReplyNotRecorded(inFlight, context, status, "its reply was not JSON");
  }
  await applyObjectChanges(changes(json, daemonResponseContext(inFlight)), context.objects);
}

/** Logs that a successful reply could not record every object change it may have made. */
function warnReplyNotRecorded(
  inFlight: InFlightRequest,
  context: DockerProxyContext,
  status: number,
  unreadableReply: string,
): void {
  context.logger.warn(
    `nono-paseo: ${inFlight.request.matched.policy.route.name} succeeded (status ${status}) but ${unreadableReply}; an object it created may not be recorded`,
  );
}

/** Applies every object change in order; each change is saved before the next one starts. */
async function applyObjectChanges(
  changes: readonly AgentDockerObjectChange[],
  objects: AgentDockerObjects,
): Promise<void> {
  for (const change of changes) {
    if (change.change === "created") await objects.add(change.object);
    else await objects.remove(change.object);
  }
}

/** Daemon response headers without hop-by-hop headers; a route may add or replace its headers. */
function replyHeaders(
  daemonHeaders: IncomingHttpHeaders,
  handling: DaemonResponseHandling | undefined,
  context: DaemonResponseContext,
): OutgoingHttpHeaders {
  const headers = withoutHopByHopHeaders(daemonHeaders);
  return handling?.headers === undefined ? headers : handling.headers(headers, context);
}

function withoutHopByHopHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const forwarded: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_BY_HOP_HEADERS.includes(name)) forwarded[name] = value;
  }
  return forwarded;
}

/** An upgrade request's strict-JSON body plus any upgraded-stream bytes received with it. */
interface UpgradeBody {
  /** The strict-JSON body; `null` when it exceeds the strict-JSON body limit. */
  readonly text: string | null;
  /** Bytes past the body that belong to the upgraded stream. */
  readonly early: Buffer;
}

/**
 * Reads an upgrade request's strict-JSON body. Node can deliver the body in the `head` buffer after
 * the headers instead of the request stream, so both are consulted. `Content-Length`, when
 * present, bounds the body; bytes beyond it in `head` already belong to the upgraded stream.
 */
async function readUpgradeBody(req: IncomingMessage, head: Buffer): Promise<UpgradeBody> {
  const contentLength = contentLengthOf(req.headers["content-length"]);
  if (contentLength === null) {
    if (head.length > MAX_STRICT_JSON_BODY_BYTES) return { text: null, early: Buffer.alloc(0) };
    if (head.length > 0) return { text: head.toString("utf8"), early: Buffer.alloc(0) };
    const body = await readStrictJsonBodyBytes(req);
    return { text: body === null ? null : body.toString("utf8"), early: Buffer.alloc(0) };
  }
  if (contentLength > MAX_STRICT_JSON_BODY_BYTES) return { text: null, early: Buffer.alloc(0) };
  if (head.length >= contentLength) {
    return {
      text: head.subarray(0, contentLength).toString("utf8"),
      early: head.subarray(contentLength),
    };
  }
  const remainder = await readStrictJsonBodyBytes(req);
  if (remainder === null) return { text: null, early: Buffer.alloc(0) };
  // When the stream already holds the whole body, `head` arrived after it and is stream data.
  if (remainder.length >= contentLength) {
    return {
      text: remainder.subarray(0, contentLength).toString("utf8"),
      early: Buffer.concat([head, remainder.subarray(contentLength)]),
    };
  }
  const body = Buffer.concat([head, remainder]);
  if (body.length > MAX_STRICT_JSON_BODY_BYTES) return { text: null, early: Buffer.alloc(0) };
  return {
    text: body.subarray(0, contentLength).toString("utf8"),
    early: body.subarray(contentLength),
  };
}

/** A valid non-negative `Content-Length`, or `null` when the header is absent or unusable. */
function contentLengthOf(value: string | string[] | undefined): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : null;
}

/** An upgrade request is decided like any other; only an allowed one reaches the daemon. */
async function handleUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  context: DockerProxyContext,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const matched = matchDockerRoute(method, url.pathname);
  if ("outcome" in matched) {
    const denied = refusal(matched);
    return writeRawReply(socket, denied.status, JSON.stringify({ message: denied.message }));
  }
  if (matched.policy.upgrade !== true) {
    return writeRawReply(
      socket,
      403,
      JSON.stringify({
        message: `nono-paseo: ${matched.policy.route.name} does not accept a connection upgrade`,
      }),
    );
  }
  let bodyText: string | null = null;
  let early = head;
  if (matched.policy.requestBody.kind === "json") {
    const body = await readUpgradeBody(req, head);
    if (body.text === null) {
      return writeRawReply(
        socket,
        400,
        JSON.stringify({
          message: "nono-paseo: request body exceeds the 1 MiB strict-JSON body limit",
        }),
      );
    }
    bodyText = body.text;
    early = body.early;
  }
  const outcome = await decideIncoming(
    matched,
    url.searchParams,
    bodyText === "" ? null : bodyText,
    context,
  );
  if (outcome.kind === "refusal")
    return writeRawReply(socket, outcome.status, JSON.stringify({ message: outcome.message }));
  pipeUpgrade(req, socket, early, outcome, context);
}

/**
 * Joins the client and daemon sockets after an allowed upgrade.
 *
 * `docker attach` and `exec start` switch the HTTP connection to a raw bidirectional stream once
 * the daemon accepts the upgrade, so the two sockets are joined. Bytes the client sent after its
 * body already belong to the stream and are passed to the daemon first.
 */
function pipeUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  early: Buffer,
  inFlight: InFlightRequest,
  context: DockerProxyContext,
): void {
  const body = forwardedBodyText(inFlight.allowed.request);
  let daemonRequest: ClientRequest | null = null;
  let daemonSocket: Duplex | null = null;
  socket.on("error", (error) => failUpgrade(socket, context, error));
  socket.on("close", () => {
    daemonRequest?.destroy();
    daemonSocket?.destroy();
  });
  daemonRequest = context.daemon.forward({
    method: req.method ?? "GET",
    path: forwardTarget(inFlight.allowed.request),
    headers: forwardRequestHeaders(req.headers, body, { upgrade: true, streamBody: false }),
  });
  daemonRequest.on(
    "upgrade",
    (daemonResponse: IncomingMessage, upgradedSocket: Duplex, daemonHead: Buffer) => {
      daemonSocket = upgradedSocket;
      upgradedSocket.on("error", (error) => {
        failUpgrade(socket, context, error);
        upgradedSocket.destroy();
      });
      upgradedSocket.on("close", () => socket.destroy());
      socket.write(rawResponseHead(daemonResponse));
      if (daemonHead.length > 0) socket.write(daemonHead);
      if (early.length > 0) upgradedSocket.write(early);
      socket.pipe(upgradedSocket);
      upgradedSocket.pipe(socket);
    },
  );
  daemonRequest.on("response", (daemonResponse) => {
    collectBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES).then(
      (text) => writeRawReply(socket, daemonResponse.statusCode ?? 502, text),
      (error: unknown) => failUpgrade(socket, context, error),
    );
  });
  daemonRequest.on("error", (error) => failUpgrade(socket, context, error));
  daemonRequest.end(body ?? undefined);
}

/** The body text to forward; the policy fills generated volume names before this point. */
function forwardedBodyText(request: DockerRequestToForward): string | null {
  if (request.body === null) return null;
  if (typeof request.body === "string") return request.body;
  throw new Error("A Docker request body still awaits generated anonymous volume names.");
}

function forwardTarget(request: DockerRequestToForward): string {
  const query = request.query.toString();
  return query === "" ? request.path : `${request.path}?${query}`;
}

function forwardRequestHeaders(
  headers: IncomingHttpHeaders,
  forwardBody: string | null,
  options: { readonly upgrade: boolean; readonly streamBody: boolean },
): OutgoingHttpHeaders {
  const forwarded: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || name === "host" || HOP_BY_HOP_HEADERS.includes(name)) continue;
    if (name === "content-length" && !options.streamBody) continue;
    if (name === "content-type" && forwardBody !== null) continue;
    forwarded[name] = value;
  }
  if (forwardBody !== null) {
    forwarded["content-length"] = Buffer.byteLength(forwardBody, "utf8");
    forwarded["content-type"] = "application/json";
  }
  if (options.upgrade) {
    forwarded["connection"] = "Upgrade";
    forwarded["upgrade"] = typeof headers.upgrade === "string" ? headers.upgrade : "tcp";
  }
  return forwarded;
}

function refusal(denial: Deny): ProxyRefusal {
  return {
    kind: "refusal",
    status: REFUSAL_STATUS[denial.status],
    message: `nono-paseo: ${denial.reason}`,
  };
}

function unreachable(context: DockerProxyContext, reason: string): ProxyRefusal {
  const message = `nono-paseo: Docker daemon unreachable at ${context.daemon.socketPath} (${reason})`;
  context.logger.warn(message);
  return { kind: "refusal", status: 502, message };
}

function sendRefusal(res: ServerResponse, proxyRefusal: ProxyRefusal): void {
  const body = JSON.stringify({ message: proxyRefusal.message });
  res.writeHead(proxyRefusal.status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

function failRequest(res: ServerResponse, context: DockerProxyContext, error: unknown): void {
  const reason = describeError(error);
  context.logger.warn(`nono-paseo: Docker daemon proxy request failed: ${reason}`);
  if (res.headersSent) res.destroy();
  else sendRefusal(res, unreachable(context, reason));
}

function failUpgrade(socket: Duplex, context: DockerProxyContext, error: unknown): void {
  context.logger.warn(`nono-paseo: Docker daemon proxy stream failed: ${describeError(error)}`);
  socket.destroy();
}

function writeRawReply(socket: Duplex, status: number, body: string): void {
  const reason = STATUS_CODES[status] ?? "";
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body, "utf8")}\r\nConnection: close\r\n\r\n${body}`,
  );
}

function rawResponseHead(response: IncomingMessage): string {
  let head = `HTTP/1.1 ${response.statusCode ?? 101} ${response.statusMessage ?? ""}\r\n`;
  for (let index = 0; index + 1 < response.rawHeaders.length; index += 2) {
    head += `${response.rawHeaders[index]}: ${response.rawHeaders[index + 1]}\r\n`;
  }
  return `${head}\r\n`;
}

function track(sockets: Set<Duplex>, socket: Duplex): void {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
}

function listen(server: Server, socketPath: UnixSocketPath): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

async function closeServer(server: Server, sockets: Set<Duplex>): Promise<void> {
  for (const socket of sockets) socket.destroy();
  if (!server.listening) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
