/**
 * Describes an unexpected value for a diagnostic: an `Error`'s message, or the value's string
 * form for anything thrown that is not an `Error`.
 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
