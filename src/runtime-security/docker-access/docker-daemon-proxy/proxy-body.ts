import type { IncomingMessage } from "node:http";
import { MAX_STRICT_JSON_BODY_BYTES } from "../request-policy/docker-request-policy.ts";

/**
 * Body byte limits and strict-JSON request body reading shared by the plain HTTP and upgrade
 * relays of the Docker daemon proxy.
 */

/** The largest daemon reply body the proxy buffers to shape or record; larger replies fail. */
export const BUFFERED_RESPONSE_LIMIT_BYTES = 32 * 1_048_576;

/**
 * Reads a strict-JSON request body as bytes; `null` when it exceeds the limit (the rest is
 * drained, not kept).
 */
export async function readStrictJsonBodyBytes(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total <= MAX_STRICT_JSON_BODY_BYTES) chunks.push(buffer);
  }
  return total > MAX_STRICT_JSON_BODY_BYTES ? null : Buffer.concat(chunks);
}
