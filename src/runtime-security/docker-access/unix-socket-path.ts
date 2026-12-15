import { isAbsolute } from "node:path";

/**
 * The validated unix socket path value object used for Docker daemon and proxy sockets.
 */

declare const unixSocketPathBrand: unique symbol;

/**
 * An absolute unix socket path that fits the platform's socket path limit.
 *
 * Created only by `unixSocketPath` for sockets the plugin itself produces. The type records the
 * check made at creation; the platform still rejects a path that no longer fits at listen time.
 */
export type UnixSocketPath = string & { readonly [unixSocketPathBrand]: "UnixSocketPath" };

/** macOS limits a unix socket path to 104 bytes including the terminator; keep a margin. */
export const MAX_SOCKET_PATH_LENGTH = 100;

/**
 * Validates an absolute unix socket path for the named socket role.
 *
 * Throws when the path is relative or longer than `MAX_SOCKET_PATH_LENGTH` bytes. The error names
 * the role so the caller can report which socket could not be created.
 */
export function unixSocketPath(
  value: string,
  role: "Docker daemon socket" | "Docker daemon proxy socket",
): UnixSocketPath {
  if (!isAbsolute(value)) {
    throw new Error(`The ${role} "${value}" is not an absolute path.`);
  }
  if (Buffer.byteLength(value, "utf8") > MAX_SOCKET_PATH_LENGTH) {
    throw new Error(
      `The ${role} "${value}" is longer than ${MAX_SOCKET_PATH_LENGTH} bytes; use a shorter socket path.`,
    );
  }
  return value as UnixSocketPath;
}
