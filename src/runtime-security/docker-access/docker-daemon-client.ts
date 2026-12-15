import {
  request as httpRequest,
  type ClientRequest,
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
} from "node:http";
import { parseDockerApiVersion, type DockerApiVersion } from "./docker-api-version.ts";
import { describeError } from "../error-description.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * The client for the host Docker daemon's unix socket: JSON lookups, API version discovery, and
 * request forwarding.
 */

/** One answer from the daemon; HTTP error statuses are answers, not failures. */
export type DockerDaemonAnswer =
  | {
      readonly reachable: true;
      readonly status: number;
      readonly headers: IncomingHttpHeaders;
      readonly json: unknown;
    }
  | { readonly reachable: false; readonly reason: string };

/** The daemon's newest API version from `GET /_ping`, or why it could not be read. */
export type DockerApiVersionLookup =
  | { readonly version: DockerApiVersion; readonly reason: null }
  | { readonly version: null; readonly reason: string };

/** One request the Docker daemon proxy forwards on behalf of a sandboxed Docker client. */
export interface DockerDaemonForward {
  readonly method: string;
  readonly path: string;
  readonly headers: OutgoingHttpHeaders;
}

/**
 * The host's Docker daemon on its unix socket.
 *
 * Every daemon call goes through one of these clients: the proxy uses `forward` for Docker client
 * requests, while name resolution and cleanup use `requestJson`. A client answers HTTP error
 * statuses as answers; it reports transport failures as unreachable.
 */
export interface DockerDaemonClient {
  /** The daemon socket this client is bound to. */
  readonly socketPath: UnixSocketPath;
  /** Sends one JSON request to the daemon over its unix socket. Never rejects. */
  requestJson(method: string, path: string, body?: string | null): Promise<DockerDaemonAnswer>;
  /**
   * The newest API version the daemon supports, from `GET /_ping`; `version` is `null` with the
   * reason when it cannot be read.
   */
  newestApiVersion(): Promise<DockerApiVersionLookup>;
  /**
   * Creates a request to the daemon; the caller ends it with the body or pipes a stream body.
   * Forwarded responses may be held or streamed, so no response timeout is applied.
   */
  forward(forward: DockerDaemonForward): ClientRequest;
}

/**
 * A daemon reply body that exceeded the byte limit its reader buffers; carries that limit in
 * bytes.
 */
export class DaemonReplyTooLargeError extends Error {
  readonly limitBytes: number;

  constructor(limitBytes: number) {
    super(`message body exceeds ${limitBytes} bytes`);
    this.name = "DaemonReplyTooLargeError";
    this.limitBytes = limitBytes;
  }
}

const DAEMON_REQUEST_TIMEOUT_MS = 15_000;
const DAEMON_RESPONSE_LIMIT_BYTES = 16 * 1_048_576;

/** Binds a daemon client to the daemon's socket path. */
export function createDockerDaemonClient(socketPath: UnixSocketPath): DockerDaemonClient {
  return {
    socketPath,
    requestJson: (method, path, body = null) => requestJson(socketPath, method, path, body),
    newestApiVersion: async () => {
      const answer = await requestJson(socketPath, "GET", "/_ping");
      if (!answer.reachable) return { version: null, reason: answer.reason };
      const version = parseDockerApiVersion(answer.headers["api-version"]);
      return version === null
        ? { version: null, reason: "the /_ping reply carried no valid Api-Version header" }
        : { version, reason: null };
    },
    forward: (forward) =>
      httpRequest({
        socketPath,
        method: forward.method,
        path: forward.path,
        headers: forward.headers,
      }),
  };
}

/** Reads a whole daemon response body as UTF-8; rejects when it exceeds `limit` bytes. */
export async function collectBody(stream: AsyncIterable<unknown>, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    total += buffer.length;
    if (total > limit) throw new DaemonReplyTooLargeError(limit);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Parses daemon output; `null` for an empty or non-JSON body. */
export function parseJsonOrNull(text: string): unknown {
  if (text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function requestJson(
  socketPath: UnixSocketPath,
  method: string,
  path: string,
  body: string | null = null,
): Promise<DockerDaemonAnswer> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(Buffer.byteLength(body, "utf8"));
    }
    const req = httpRequest({ socketPath, method, path, headers }, (res) => {
      collectBody(res, DAEMON_RESPONSE_LIMIT_BYTES).then(
        (text) =>
          resolve({
            reachable: true,
            status: res.statusCode ?? 0,
            headers: res.headers,
            json: parseJsonOrNull(text),
          }),
        (error: unknown) => resolve({ reachable: false, reason: describeError(error) }),
      );
    });
    req.setTimeout(DAEMON_REQUEST_TIMEOUT_MS, () =>
      req.destroy(new Error(`no answer within ${DAEMON_REQUEST_TIMEOUT_MS} ms`)),
    );
    req.on("error", (error) => resolve({ reachable: false, reason: error.message }));
    req.end(body ?? undefined);
  });
}
