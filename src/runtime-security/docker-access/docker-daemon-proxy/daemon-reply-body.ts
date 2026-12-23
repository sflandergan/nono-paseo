import { parseJsonOrNull } from "../docker-daemon-client.ts";

/** Reads a buffered daemon reply body as JSON once, and writes it back as text once. */

/** A reply body as JSON, or as plain text when it is empty or not JSON. */
export type DaemonReplyBody =
  | { readonly kind: "json"; readonly json: unknown }
  | { readonly kind: "text"; readonly text: string };

export function parseDaemonReplyBody(text: string): DaemonReplyBody {
  const json = parseJsonOrNull(text);
  return json === null ? { kind: "text", text } : { kind: "json", json };
}

export function daemonReplyBodyText(body: DaemonReplyBody): string {
  return body.kind === "json" ? JSON.stringify(body.json) : body.text;
}
