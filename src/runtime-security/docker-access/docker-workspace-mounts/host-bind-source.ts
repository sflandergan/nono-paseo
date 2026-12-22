/** The source of a host bind mount: an absolute host path as the client wrote it. */

declare const hostBindSourceBrand: unique symbol;

export type HostBindSource = string & { readonly [hostBindSourceBrand]: "HostBindSource" };

/** An absolute path without NUL, or `null`. */
export function parseHostBindSource(value: unknown): HostBindSource | null {
  return typeof value === "string" && value.startsWith("/") && !value.includes("\0")
    ? (value as HostBindSource)
    : null;
}
