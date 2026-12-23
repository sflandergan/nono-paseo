/** Parses JSON text whose validity is not known. */

/** The parsed value; `null` for empty or invalid JSON, and for the JSON value `null`. */
export function parseJsonOrNull(text: string): unknown {
  if (text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
