/** Reads the code Node.js attaches to a system error, such as `ENOENT`. */

export function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}
