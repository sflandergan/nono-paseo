import { STATUS_CODES, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { DockerAccessLogger } from "../docker-access-logger.ts";
import type { Deny } from "../request-policy/docker-policy-decision.ts";
import type { UnixSocketPath } from "../unix-socket-path.ts";

/**
 * The Docker daemon proxy's error replies: deny, daemon-unreachable, relayed daemon lookup errors,
 * oversized request body, and oversized daemon reply answers, and their plain HTTP and raw-socket
 * writers.
 */

/** An error reply the Docker daemon proxy sends to the client, with its HTTP status and message. */
export interface ProxyErrorReply {
  readonly kind: "error";
  readonly status: number;
  readonly message: string;
}

const DENIED_REPLY_STATUS = { forbidden: 403, malformed: 400, "not-found": 404 } as const;
const BYTES_PER_MIB = 1_048_576;

/** The proxy's error reply for a denied request, carrying the denial's HTTP status and reason. */
export function deniedReply(deny: Deny): ProxyErrorReply {
  return {
    kind: "error",
    status: DENIED_REPLY_STATUS[deny.status],
    message: `nono-paseo: ${deny.reason}`,
  };
}

/** The 502 error reply for an unreachable daemon; also warns with the same message. */
export function unreachableReply(
  daemonSocketPath: UnixSocketPath,
  logger: DockerAccessLogger,
  reason: string,
): ProxyErrorReply {
  const message = `nono-paseo: Docker daemon unreachable at ${daemonSocketPath} (${reason})`;
  logger.warn(message);
  return { kind: "error", status: 502, message };
}

/**
 * Relays the daemon's own error answer to one of the proxy's object lookups with its status and
 * message unchanged, as the Docker CLI would show it without the proxy; also warns with the lookup
 * path and status.
 */
export function daemonLookupErrorReply(
  daemonError: { readonly status: number; readonly message: string; readonly lookupPath: string },
  logger: DockerAccessLogger,
): ProxyErrorReply {
  logger.warn(
    `nono-paseo: Docker daemon answered ${daemonError.status} to ${daemonError.lookupPath}`,
  );
  return { kind: "error", status: daemonError.status, message: daemonError.message };
}

/** The 400 error reply for a strict-JSON request body over the 1 MiB limit. */
export function oversizedBodyReply(): ProxyErrorReply {
  return {
    kind: "error",
    status: 400,
    message: "nono-paseo: request body exceeds the 1 MiB strict-JSON body limit",
  };
}

/** The 502 error reply for a buffered daemon reply over the proxy's size limit. */
export function oversizedDaemonReplyReply(limitBytes: number): ProxyErrorReply {
  return {
    kind: "error",
    status: 502,
    message: `nono-paseo: Docker daemon reply exceeds the ${limitBytes / BYTES_PER_MIB} MiB limit`,
  };
}

/** Sends an error reply on a plain HTTP response as a JSON message body. */
export function sendErrorReply(res: ServerResponse, reply: ProxyErrorReply): void {
  const body = JSON.stringify({ message: reply.message });
  res.writeHead(reply.status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

/**
 * Writes a raw HTTP reply with JSON content headers and the body on the socket, then ends it; the
 * proxy uses it for raw error replies and a daemon's non-upgrade answer to an upgrade request.
 */
export function writeRawErrorReply(socket: Duplex, status: number, body: string): void {
  const reason = STATUS_CODES[status] ?? "";
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body, "utf8")}\r\nConnection: close\r\n\r\n${body}`,
  );
}
