import { chmod, mkdir, rm } from "node:fs/promises";
import {
  createServer,
  STATUS_CODES,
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
import { collectBody, parseJsonOrNull, type DockerDaemonClient } from "./docker-daemon-client.ts";
import { resolveDockerObjectReferences } from "./docker-object-resolution.ts";
import { withCompletedBody, type Allow, type DockerPolicyDecision } from "./docker-policy-decision.ts";
import {
  isDenied,
  judgeDockerRequest,
  MAX_STRICT_JSON_BODY_BYTES,
  readDockerRequest,
} from "./docker-request-policy.ts";
import {
  afterForwardedResponse,
  HOP_BY_HOP_HEADERS,
  isBufferedRoute,
  responseBody,
  responseHeaders,
  type ForwardedDockerRequest,
} from "./docker-response-handling.ts";
import { matchRoute, splitApiPath, type BodyHandling } from "./docker-routes.ts";
import { describeError } from "../error-description.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

const PROXY_DIRECTORY_MODE = 0o700;
const PROXY_SOCKET_MODE = 0o600;
const BUFFERED_RESPONSE_LIMIT_BYTES = 32 * 1_048_576;
const REFUSAL_STATUS = { forbidden: 403, malformed: 400, "not-found": 404 } as const;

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

interface IncomingDockerRequest {
  readonly method: string;
  readonly url: URL;
  readonly bodyText: string | null;
}

/** The proxy's answer without the daemon. */
interface ProxyRefusal {
  readonly kind: "refusal";
  readonly status: number;
  readonly message: string;
}

type ProxyOutcome =
  | ProxyRefusal
  | { readonly kind: "forward"; readonly request: ForwardedDockerRequest };

/**
 * Starts the agent's Docker daemon proxy; replaces a stale socket file and makes the socket
 * private to the user.
 */
export async function startDockerDaemonProxy(options: DockerDaemonProxyOptions): Promise<DockerDaemonProxy> {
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
    handleUpgrade(req, socket, head, context).catch((error: unknown) => failUpgrade(socket, context, error));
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
async function daemonApiVersionOf(context: DockerProxyContext): Promise<DockerApiVersion | null> {
  context.knownApiVersion ??= await context.daemon.newestApiVersion();
  return context.knownApiVersion;
}

/** Reads the daemon version, then reads, resolves, and judges the request. */
async function decideIncoming(
  incoming: IncomingDockerRequest,
  context: DockerProxyContext,
): Promise<ProxyOutcome> {
  const daemonApiVersion = await daemonApiVersionOf(context);
  if (daemonApiVersion === null) return unreachable(context);
  const reading = readDockerRequest({
    method: incoming.method,
    path: incoming.url.pathname,
    query: incoming.url.searchParams,
    body: incoming.bodyText,
    daemonApiVersion,
  });
  if (isDenied(reading)) return refusal(reading);
  const resolution = await resolveDockerObjectReferences(context.daemon, reading.references);
  if (!resolution.reachable) return unreachable(context);
  const judged = judgeDockerRequest(reading, context.objects, resolution.resolved);
  if (judged.outcome !== "allow") return refusal(judged);
  const allowed = completeAnonymousVolumes(judged, context.objects);
  return {
    kind: "forward",
    request: {
      prepared: reading,
      allowed,
      resolved: resolution.resolved,
      resources: context.objects,
      daemonApiVersion,
    },
  };
}

/** Reserves the anonymous volume names the policy says the body needs and completes the body. */
function completeAnonymousVolumes(allowed: Allow, objects: AgentDockerObjects): Allow {
  if (allowed.completeBody === null) return allowed;
  const names = Array.from({ length: allowed.anonymousVolumeSlots }, () => objects.reserveAnonymousVolumeName());
  return withCompletedBody(allowed, names);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: DockerProxyContext,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const bodyHandling = bodyHandlingOf(method, url);
  let bodyText: string | null = null;
  if (bodyHandling === "strict-json") {
    bodyText = await readStrictJsonBody(req);
    if (bodyText === null) return sendRefusal(res, { kind: "refusal", status: 400, message: "nono-paseo: request body exceeds the 1 MiB strict-JSON body limit" });
  } else if (bodyHandling === "none") {
    req.resume();
  }
  const outcome = await decideIncoming({ method, url, bodyText: bodyText === "" ? null : bodyText }, context);
  if (outcome.kind === "forward") return forwardRequest(req, res, outcome.request, bodyHandling, context);
  if (bodyHandling === "stream") req.resume();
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
  forwarded: ForwardedDockerRequest,
  bodyHandling: BodyHandling,
  context: DockerProxyContext,
): void {
  const daemonRequest = context.daemon.forward({
    method: forwarded.prepared.method,
    path: forwardTarget(forwarded.allowed),
    headers: forwardRequestHeaders(req.headers, forwarded.allowed, {
      upgrade: false,
      streamBody: bodyHandling === "stream",
    }),
  });
  daemonRequest.on("error", (error) => failRequest(res, context, error));
  daemonRequest.on("response", (daemonResponse) => {
    relayResponse(daemonResponse, res, forwarded).catch((error: unknown) => failRequest(res, context, error));
  });
  if (forwarded.allowed.forwardBody !== null) daemonRequest.end(forwarded.allowed.forwardBody);
  else if (bodyHandling === "stream") req.pipe(daemonRequest);
  else daemonRequest.end();
}

/** Buffered routes are saved and filtered before the reply; others are piped. */
async function relayResponse(
  daemonResponse: IncomingMessage,
  res: ServerResponse,
  forwarded: ForwardedDockerRequest,
): Promise<void> {
  const status = daemonResponse.statusCode ?? 502;
  const headers = responseHeaders(daemonResponse.headers, forwarded);
  if (!isBufferedRoute(forwarded.allowed.route)) {
    res.writeHead(status, headers);
    // A held response (for example `POST /containers/{id}/wait`) sends its headers long before its
    // body; without flushing, Node holds them until the first body chunk and the client deadlocks.
    res.flushHeaders();
    daemonResponse.pipe(res);
    return;
  }
  const text = await collectBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES);
  const json = parseJsonOrNull(text);
  await afterForwardedResponse(forwarded, status, json);
  const body = json === null ? text : JSON.stringify(responseBody(forwarded, json));
  res.writeHead(status, { ...headers, "content-length": Buffer.byteLength(body, "utf8") });
  res.end(body);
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
    return { text: head.subarray(0, contentLength).toString("utf8"), early: head.subarray(contentLength) };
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
  return { text: body.subarray(0, contentLength).toString("utf8"), early: body.subarray(contentLength) };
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
  let bodyText: string | null = null;
  let early = head;
  if (bodyHandlingOf(method, url) === "strict-json") {
    const body = await readUpgradeBody(req, head);
    if (body.text === null) {
      return writeRawReply(socket, 400, JSON.stringify({ message: "nono-paseo: request body exceeds the 1 MiB strict-JSON body limit" }));
    }
    bodyText = body.text;
    early = body.early;
  }
  const outcome = await decideIncoming({ method, url, bodyText: bodyText === "" ? null : bodyText }, context);
  if (outcome.kind === "refusal") return writeRawReply(socket, outcome.status, JSON.stringify({ message: outcome.message }));
  pipeUpgrade(req, socket, early, outcome.request, context);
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
  forwarded: ForwardedDockerRequest,
  context: DockerProxyContext,
): void {
  const daemonRequest = context.daemon.forward({
    method: forwarded.prepared.method,
    path: forwardTarget(forwarded.allowed),
    headers: forwardRequestHeaders(req.headers, forwarded.allowed, { upgrade: true, streamBody: false }),
  });
  daemonRequest.on("upgrade", (daemonResponse: IncomingMessage, daemonSocket: Duplex, daemonHead: Buffer) => {
    socket.write(rawResponseHead(daemonResponse));
    if (daemonHead.length > 0) socket.write(daemonHead);
    if (early.length > 0) daemonSocket.write(early);
    socket.pipe(daemonSocket);
    daemonSocket.pipe(socket);
    socket.on("close", () => daemonSocket.destroy());
    daemonSocket.on("close", () => socket.destroy());
  });
  daemonRequest.on("response", (daemonResponse) => {
    collectBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES).then(
      (text) => writeRawReply(socket, daemonResponse.statusCode ?? 502, text),
      (error: unknown) => failUpgrade(socket, context, error),
    );
  });
  daemonRequest.on("error", (error) => failUpgrade(socket, context, error));
  daemonRequest.end(forwarded.allowed.forwardBody ?? undefined);
}

function bodyHandlingOf(method: string, url: URL): BodyHandling {
  const path = splitApiPath(url.pathname);
  if ("denial" in path) return "none";
  const matched = matchRoute(method, path.segments);
  return matched === null || !matched.matched ? "none" : matched.route.bodyHandling;
}

function forwardTarget(allowed: Allow): string {
  const query = allowed.forwardQuery.toString();
  return query === "" ? allowed.forwardPath : `${allowed.forwardPath}?${query}`;
}

function forwardRequestHeaders(
  headers: IncomingHttpHeaders,
  allowed: Allow,
  options: { readonly upgrade: boolean; readonly streamBody: boolean },
): OutgoingHttpHeaders {
  const forwarded: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || name === "host" || HOP_BY_HOP_HEADERS.includes(name)) continue;
    if (name === "content-length" && !options.streamBody) continue;
    forwarded[name] = value;
  }
  if (allowed.forwardBody !== null) forwarded["content-length"] = Buffer.byteLength(allowed.forwardBody, "utf8");
  if (options.upgrade) {
    forwarded["connection"] = "Upgrade";
    forwarded["upgrade"] = typeof headers.upgrade === "string" ? headers.upgrade : "tcp";
  }
  return forwarded;
}

function refusal(judged: DockerPolicyDecision): ProxyRefusal {
  if (judged.outcome === "allow") {
    return { kind: "refusal", status: 500, message: "nono-paseo: request was allowed before its names were resolved" };
  }
  return { kind: "refusal", status: REFUSAL_STATUS[judged.status], message: `nono-paseo: ${judged.reason}` };
}

function unreachable(context: DockerProxyContext): ProxyRefusal {
  return {
    kind: "refusal",
    status: 502,
    message: `nono-paseo: Docker daemon unreachable at ${context.daemon.socketPath}`,
  };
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
  context.logger.warn(`nono-paseo: Docker daemon proxy request failed: ${describeError(error)}`);
  if (res.headersSent) res.destroy();
  else sendRefusal(res, unreachable(context));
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
