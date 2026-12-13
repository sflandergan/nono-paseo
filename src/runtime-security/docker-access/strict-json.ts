import { parse } from "lossless-json";

/**
 * Strict JSON parsing for request bodies the Docker proxy checks.
 *
 * `JSON.parse` keeps the last value of a repeated key, so the policy and the daemon could read
 * different values from the same body. This module refuses a repeated key whose values differ,
 * rejects nesting deeper than 100 levels before the parser can exhaust the call stack, and never
 * echoes body content in an error. `lossless-json` accepts a repeated key whose values are equal;
 * such a body reads the same under either parser, so the two readers cannot disagree about its
 * value.
 */

const MAX_DEPTH = 100;
const REPEATED_FIELD_MESSAGE = "repeated field in JSON body";

/**
 * Parses one JSON request body strictly. Throws `Error("malformed JSON body")` for malformed input
 * and `Error("repeated field in JSON body")` for a repeated key; neither message echoes the body.
 */
export function parseStrictJson(text: string): unknown {
  if (exceedsMaxDepth(text)) throw malformed();
  try {
    return parse(text, null, {
      parseNumber: Number,
      onDuplicateKey: () => {
        throw repeatedField();
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === REPEATED_FIELD_MESSAGE) throw error;
    throw malformed();
  }
}

/** True for a JSON object (not an array or null). */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Counts unquoted `{` and `[` so the depth check runs before the parser can overflow the stack. */
function exceedsMaxDepth(text: string): boolean {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === "{" || char === "[") {
      depth += 1;
      if (depth > MAX_DEPTH) return true;
    } else if (char === "}" || char === "]") {
      depth -= 1;
    }
  }
  return false;
}

function repeatedField(): Error {
  return new Error(REPEATED_FIELD_MESSAGE);
}

function malformed(): Error {
  return new Error("malformed JSON body");
}
