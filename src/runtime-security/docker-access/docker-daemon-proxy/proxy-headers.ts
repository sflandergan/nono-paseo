import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders } from "node:http";
import type {
  DaemonResponseContext,
  DaemonResponseHandling,
} from "../request-policy/docker-route-policy.ts";

/**
 * The Docker daemon proxy's HTTP header translation: drops hop-by-hop headers, forwards client
 * request headers to the daemon, and reshapes daemon reply headers.
 */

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

/**
 * Request headers for the daemon: drops hop-by-hop and host headers, sets the re-serialised JSON
 * body's length and type, and keeps the upgrade handshake when asked.
 */
export function forwardRequestHeaders(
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

/** Daemon response headers without hop-by-hop headers; a route may add or replace its headers. */
export function daemonReplyHeaders(
  daemonHeaders: IncomingHttpHeaders,
  handling: DaemonResponseHandling | undefined,
  context: DaemonResponseContext,
): OutgoingHttpHeaders {
  const headers = withoutHopByHopHeaders(daemonHeaders);
  return handling?.headers === undefined ? headers : handling.headers(headers, context);
}

/** The daemon's status line and raw headers as a raw HTTP response head, with the final blank line. */
export function rawResponseHead(response: IncomingMessage): string {
  let head = `HTTP/1.1 ${response.statusCode ?? 101} ${response.statusMessage ?? ""}\r\n`;
  for (let index = 0; index + 1 < response.rawHeaders.length; index += 2) {
    head += `${response.rawHeaders[index]}: ${response.rawHeaders[index + 1]}\r\n`;
  }
  return `${head}\r\n`;
}

function withoutHopByHopHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const forwarded: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_BY_HOP_HEADERS.includes(name)) forwarded[name] = value;
  }
  return forwarded;
}
