/** The source of a host bind mount: an absolute host path as the client wrote it. */

declare const hostBindSourceBrand: unique symbol;

export type HostBindSource = string & { readonly [hostBindSourceBrand]: "HostBindSource" };

/** An absolute path without NUL, or `null`. */
export function parseHostBindSource(source: unknown): HostBindSource | null {
  return typeof source === "string" && source.startsWith("/") && !source.includes("\0")
    ? (source as HostBindSource)
    : null;
}
