import { request, type IncomingHttpHeaders } from "node:http";
import { parseDockerApiVersion, type DockerApiVersion } from "./docker-api-version.ts";

const UPSTREAM_TIMEOUT_MS = 15_000;
const UPSTREAM_RESPONSE_LIMIT_BYTES = 16 * 1_048_576;

/** One answer from the daemon; HTTP error statuses are answers, not failures. */
export type UpstreamResult =
  | { readonly reachable: true; readonly status: number; readonly headers: IncomingHttpHeaders; readonly json: unknown }
  | { readonly reachable: false; readonly reason: string };

/** Sends one JSON request to the daemon over its unix socket. Never rejects. */
export function upstreamJsonRequest(
  socketPath: string,
  method: string,
  path: string,
  body: string | null = null,
): Promise<UpstreamResult> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(Buffer.byteLength(body, "utf8"));
    }
    const req = request({ socketPath, method, path, headers }, (res) => {
      collectBody(res, UPSTREAM_RESPONSE_LIMIT_BYTES).then(
        (text) => resolve({ reachable: true, status: res.statusCode ?? 0, headers: res.headers, json: parseJsonOrNull(text) }),
        (error: unknown) => resolve({ reachable: false, reason: describeError(error) }),
      );
    });
    req.setTimeout(UPSTREAM_TIMEOUT_MS, () => req.destroy(new Error(`no answer within ${UPSTREAM_TIMEOUT_MS} ms`)));
    req.on("error", (error) => resolve({ reachable: false, reason: error.message }));
    req.end(body ?? undefined);
  });
}

/** The newest API version the daemon supports, from `GET /_ping`, or `null` when it cannot be read. */
export async function readDaemonApiVersion(socketPath: string): Promise<DockerApiVersion | null> {
  const result = await upstreamJsonRequest(socketPath, "GET", "/_ping");
  const version = result.reachable ? result.headers["api-version"] : undefined;
  return parseDockerApiVersion(version);
}

/** Reads a whole daemon response body as UTF-8; rejects when it exceeds `limit` bytes. */
export async function collectBody(stream: AsyncIterable<unknown>, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    total += buffer.length;
    if (total > limit) throw new Error(`message body exceeds ${limit} bytes`);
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

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
