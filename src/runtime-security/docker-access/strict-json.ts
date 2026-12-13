import { parse } from "lossless-json";

/**
 * Strict JSON parsing for request bodies the Docker daemon proxy checks.
 *
 * `JSON.parse` keeps the last value of a repeated key, so the policy and the daemon could read
 * different values from the same body. `lossless-json` reports only repeats whose values differ,
 * so this module pre-scans the raw text to refuse every repeated key, including equal values. The
 * stricter rule keeps the policy and the daemon from ever reading different values. It also rejects
 * nesting deeper than 100 levels before the parser can exhaust the call stack and never echoes body
 * content in an error.
 */

const MAX_DEPTH = 100;
const REPEATED_FIELD_MESSAGE = "repeated field in JSON body";

/**
 * Parses one JSON request body strictly. Throws `Error("malformed JSON body")` for malformed input
 * and `Error("repeated field in JSON body")` for a repeated key; neither message echoes the body.
 */
export function parseStrictJson(text: string): unknown {
  if (exceedsMaxDepth(text)) throw malformed();
  if (hasRepeatedField(text)) throw repeatedField();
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

interface ObjectFrame {
  readonly kind: "object";
  readonly keys: Set<string>;
  expectingKey: boolean;
}

interface ArrayFrame {
  readonly kind: "array";
}

type Frame = ObjectFrame | ArrayFrame;
type StringOutcome = "key" | "value" | "repeated" | "abandon";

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

/**
 * Finds a repeated key at any depth before parsing. Abandons at anything that does not look like a
 * well-formed object or array, leaving malformed input to `lossless-json`.
 */
function hasRepeatedField(text: string): boolean {
  const frames: Frame[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      const end = stringTokenEnd(text, index);
      if (end === null) return false;
      const outcome = recordString(frames, text.slice(index, end));
      if (outcome === "abandon") return false;
      if (outcome === "repeated") return true;
      index = end;
      continue;
    }
    if (char === "{" || char === "[") {
      frames.push(openFrame(char));
    } else if (char === "}" || char === "]") {
      if (!closeFrame(frames, char)) return false;
    } else if (char === "," && !separateValue(frames)) {
      return false;
    }
    index += 1;
  }
  return false;
}

function openFrame(char: string): Frame {
  if (char === "{") return { kind: "object", keys: new Set(), expectingKey: true };
  return { kind: "array" };
}

function closeFrame(frames: Frame[], char: string): boolean {
  const frame = frames.pop();
  return frame !== undefined && frame.kind === (char === "}" ? "object" : "array");
}

function separateValue(frames: Frame[]): boolean {
  const frame = frames[frames.length - 1];
  if (frame?.kind !== "object") return true;
  if (frame.expectingKey) return false;
  frame.expectingKey = true;
  return true;
}

function recordString(frames: Frame[], token: string): StringOutcome {
  const frame = frames[frames.length - 1];
  if (frame?.kind !== "object" || !frame.expectingKey) return "value";
  let key: unknown;
  try {
    key = JSON.parse(token);
  } catch {
    return "abandon";
  }
  if (typeof key !== "string") return "abandon";
  if (frame.keys.has(key)) return "repeated";
  frame.keys.add(key);
  frame.expectingKey = false;
  return "key";
}

/** The index after the string's closing quote, or `null` if the string is unterminated. */
function stringTokenEnd(text: string, start: number): number | null {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === "\\") index += 1;
    else if (text[index] === '"') return index + 1;
  }
  return null;
}

function repeatedField(): Error {
  return new Error(REPEATED_FIELD_MESSAGE);
}

function malformed(): Error {
  return new Error("malformed JSON body");
}
