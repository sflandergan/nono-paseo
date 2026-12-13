import { chmod, mkdir, rm } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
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
import type { DockerApiVersion } from "./docker-api-version.ts";
import { withCompletedBody, type Allow, type DockerPolicyDecision } from "./docker-policy-decision.ts";
import { resolveDockerObjectReferences } from "./docker-object-resolution.ts";
import {
  isDenied,
  judgeDockerRequest,
  MAX_STRICT_JSON_BODY_BYTES,
  readDockerRequest,
} from "./docker-request-policy.ts";
import {
  HOP_BY_HOP_HEADERS,
  isBufferedRoute,
  responseBody,
  responseHeaders,
  saveExchange,
  type Exchange,
} from "./proxy-responses.ts";
import { matchRoute, splitApiPath, type BodyHandling } from "./docker-routes.ts";
import { collectBody, describeError, parseJsonOrNull, readDaemonApiVersion } from "./upstream.ts";

const PROXY_DIRECTORY_MODE = 0o700;
const PROXY_SOCKET_MODE = 0o600;
const BUFFERED_RESPONSE_LIMIT_BYTES = 32 * 1_048_576;
const REFUSAL_STATUS = { forbidden: 403, malformed: 400, "not-found": 404 } as const;

export interface DockerProxyOptions {
  /** Unix socket the sandboxed Docker client connects to. */
  readonly socketPath: string;
  /** The host's Docker daemon socket. */
  readonly upstreamSocketPath: string;
  /** The agent's Docker objects; the proxy adds and removes them as the daemon confirms. */
  readonly resources: AgentDockerObjects;
  readonly onWarning?: (message: string) => void;
}

export interface DockerProxyHandle {
  readonly socketPath: string;
  /** Stops listening and ends open connections. Safe to call more than once. */
  close(): Promise<void>;
}

interface ProxyState {
  readonly upstreamSocketPath: string;
  readonly resources: AgentDockerObjects;
  readonly daemonApiVersion: () => Promise<DockerApiVersion | null>;
  readonly warn: (message: string) => void;
}

interface IncomingDockerRequest {
  readonly method: string;
  readonly url: URL;
  readonly bodyText: string | null;
}

interface Reply {
  readonly kind: "reply";
  readonly status: number;
  readonly message: string;
}

type Handling = Reply | { readonly kind: "forward"; readonly exchange: Exchange };

/** Starts the agent's Docker proxy; replaces a stale socket file and makes the socket private. */
export async function startDockerProxy(options: DockerProxyOptions): Promise<DockerProxyHandle> {
  await mkdir(dirname(options.socketPath), { recursive: true, mode: PROXY_DIRECTORY_MODE });
  await rm(options.socketPath, { force: true });
  const proxy = proxyState(options);
  const sockets = new Set<Duplex>();
  const server = createServer((req, res) => {
    handleRequest(req, res, proxy).catch((error: unknown) => failRequest(res, proxy, error));
  });
  server.on("connection", (socket: Socket) => track(sockets, socket));
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    track(sockets, socket);
    handleUpgrade(req, socket, head, proxy).catch((error: unknown) => failUpgrade(socket, proxy, error));
  });
  await listen(server, options.socketPath);
  await chmod(options.socketPath, PROXY_SOCKET_MODE);
  return { socketPath: options.socketPath, close: () => closeServer(server, sockets) };
}

function proxyState(options: DockerProxyOptions): ProxyState {
  let known: DockerApiVersion | null = null;
  return {
    upstreamSocketPath: options.upstreamSocketPath,
    resources: options.resources,
    daemonApiVersion: async () => {
      known ??= await readDaemonApiVersion(options.upstreamSocketPath);
      return known;
    },
    warn: (message) => options.onWarning?.(`nono-paseo: ${message}`),
  };
}

/** Steps 2–4: daemon version, reading, name resolution, and the policy judgement. */
async function decideIncoming(incoming: IncomingDockerRequest, proxy: ProxyState): Promise<Handling> {
  const daemonApiVersion = await proxy.daemonApiVersion();
  if (daemonApiVersion === null) return unreachable(proxy);
  const reading = readDockerRequest({
    method: incoming.method,
    path: incoming.url.pathname,
    query: incoming.url.searchParams,
    body: incoming.bodyText,
    daemonApiVersion,
  });
  if (isDenied(reading)) return refusal(reading);
  const resolution = await resolveDockerObjectReferences(proxy.upstreamSocketPath, reading.references);
  if (!resolution.reachable) return unreachable(proxy);
  const judged = judgeDockerRequest(reading, proxy.resources, resolution.resolved);
  if (judged.outcome !== "allow") return refusal(judged);
  const allowed = completeAnonymousVolumes(judged, proxy.resources);
  const exchange = { prepared: reading, allowed, resolved: resolution.resolved, resources: proxy.resources, daemonApiVersion };
  return { kind: "forward", exchange };
}

/** Reserves the anonymous volume names the policy says the body needs and completes the body. */
function completeAnonymousVolumes(allowed: Allow, resources: AgentDockerObjects): Allow {
  if (allowed.completeBody === null) return allowed;
  const names = Array.from({ length: allowed.anonymousVolumeSlots }, () => resources.reserveAnonymousVolumeName());
  return withCompletedBody(allowed, names);
}

async function handleRequest(req: IncomingMessage, res: ServerResponse, proxy: ProxyState): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const bodyHandling = bodyHandlingOf(method, url);
  let bodyText: string | null = null;
  if (bodyHandling === "strict-json") {
    bodyText = await readStrictJsonBody(req);
    if (bodyText === null) return sendReply(res, { kind: "reply", status: 400, message: "nono-paseo: request body exceeds the 1 MiB strict-JSON body limit" });
  } else if (bodyHandling === "none") {
    req.resume();
  }
  const handling = await decideIncoming({ method, url, bodyText: bodyText === "" ? null : bodyText }, proxy);
  if (handling.kind === "forward") return forward(req, res, handling.exchange, bodyHandling, proxy);
  if (bodyHandling === "stream") req.resume();
  sendReply(res, handling);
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

function forward(req: IncomingMessage, res: ServerResponse, exchange: Exchange, bodyHandling: BodyHandling, proxy: ProxyState): void {
  const upstream = httpRequest({
    socketPath: proxy.upstreamSocketPath,
    method: exchange.prepared.method,
    path: forwardTarget(exchange.allowed),
    headers: forwardRequestHeaders(req.headers, exchange.allowed, { upgrade: false, streamBody: bodyHandling === "stream" }),
  });
  upstream.on("error", (error) => failRequest(res, proxy, error));
  upstream.on("response", (upstreamResponse) => {
    relayResponse(upstreamResponse, res, exchange).catch((error: unknown) => failRequest(res, proxy, error));
  });
  if (exchange.allowed.forwardBody !== null) upstream.end(exchange.allowed.forwardBody);
  else if (bodyHandling === "stream") req.pipe(upstream);
  else upstream.end();
}

/** Step 5: buffered routes are saved and filtered before the reply; others are piped. */
async function relayResponse(upstreamResponse: IncomingMessage, res: ServerResponse, exchange: Exchange): Promise<void> {
  const status = upstreamResponse.statusCode ?? 502;
  const headers = responseHeaders(upstreamResponse.headers, exchange);
  if (!isBufferedRoute(exchange.allowed.route)) {
    res.writeHead(status, headers);
    // A held response (for example `POST /containers/{id}/wait`) sends its headers long before its
    // body; without flushing, Node holds them until the first body chunk and the client deadlocks.
    res.flushHeaders();
    upstreamResponse.pipe(res);
    return;
  }
  const text = await collectBody(upstreamResponse, BUFFERED_RESPONSE_LIMIT_BYTES);
  const json = parseJsonOrNull(text);
  await saveExchange(exchange, status, json);
  const body = json === null ? text : JSON.stringify(responseBody(exchange, json));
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

/** Step 6: an upgrade request is decided like any other; only an allowed one reaches the daemon. */
async function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, proxy: ProxyState): Promise<void> {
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
  const handling = await decideIncoming({ method, url, bodyText: bodyText === "" ? null : bodyText }, proxy);
  if (handling.kind === "reply") return writeRawReply(socket, handling.status, JSON.stringify({ message: handling.message }));
  pipeUpgrade(req, socket, early, handling.exchange, proxy);
}

function pipeUpgrade(req: IncomingMessage, socket: Duplex, early: Buffer, exchange: Exchange, proxy: ProxyState): void {
  const upstream = httpRequest({
    socketPath: proxy.upstreamSocketPath,
    method: exchange.prepared.method,
    path: forwardTarget(exchange.allowed),
    headers: forwardRequestHeaders(req.headers, exchange.allowed, { upgrade: true, streamBody: false }),
  });
  upstream.on("upgrade", (upstreamResponse: IncomingMessage, upstreamSocket: Duplex, upstreamHead: Buffer) => {
    socket.write(rawResponseHead(upstreamResponse));
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (early.length > 0) upstreamSocket.write(early);
    socket.pipe(upstreamSocket);
    upstreamSocket.pipe(socket);
    socket.on("close", () => upstreamSocket.destroy());
    upstreamSocket.on("close", () => socket.destroy());
  });
  upstream.on("response", (upstreamResponse) => {
    collectBody(upstreamResponse, BUFFERED_RESPONSE_LIMIT_BYTES).then(
      (text) => writeRawReply(socket, upstreamResponse.statusCode ?? 502, text),
      (error: unknown) => failUpgrade(socket, proxy, error),
    );
  });
  upstream.on("error", (error) => failUpgrade(socket, proxy, error));
  upstream.end(exchange.allowed.forwardBody ?? undefined);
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

function refusal(judged: DockerPolicyDecision): Reply {
  if (judged.outcome === "allow") {
    return { kind: "reply", status: 500, message: "nono-paseo: request was allowed before its names were resolved" };
  }
  return { kind: "reply", status: REFUSAL_STATUS[judged.status], message: `nono-paseo: ${judged.reason}` };
}

function unreachable(proxy: ProxyState): Reply {
  return { kind: "reply", status: 502, message: `nono-paseo: Docker daemon unreachable at ${proxy.upstreamSocketPath}` };
}

function sendReply(res: ServerResponse, reply: Reply): void {
  const body = JSON.stringify({ message: reply.message });
  res.writeHead(reply.status, { "content-type": "application/json", "content-length": Buffer.byteLength(body, "utf8") });
  res.end(body);
}

function failRequest(res: ServerResponse, proxy: ProxyState, error: unknown): void {
  proxy.warn(`Docker proxy request failed: ${describeError(error)}`);
  if (res.headersSent) res.destroy();
  else sendReply(res, unreachable(proxy));
}

function failUpgrade(socket: Duplex, proxy: ProxyState, error: unknown): void {
  proxy.warn(`Docker proxy stream failed: ${describeError(error)}`);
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

function listen(server: Server, socketPath: string): Promise<void> {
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
