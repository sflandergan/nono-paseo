/**
 * Strict JSON parsing for request bodies the Docker proxy checks.
 *
 * Unlike `JSON.parse`, a repeated field name at any depth is rejected: the standard parser keeps
 * the last value silently, so a checker and the daemon could read different values. Objects are
 * created without a prototype, so a field named `__proto__` stays an ordinary field that the
 * reviewed-field check refuses. Errors never echo body content.
 */

const MAX_DEPTH = 100;
const NUMBER_PATTERN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERALS: ReadonlyArray<readonly [string, unknown]> = [
  ["true", true],
  ["false", false],
  ["null", null],
];
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

interface Cursor {
  readonly text: string;
  index: number;
}

/** Parses one JSON document strictly; throws an `Error` for any malformed or repeated input. */
export function parseCheckedJson(text: string): unknown {
  const cursor: Cursor = { text, index: 0 };
  const value = parseValue(cursor, 0);
  skipWhitespace(cursor);
  if (cursor.index !== text.length) throw malformed();
  return value;
}

/** True for a JSON object (not an array or null). */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseValue(cursor: Cursor, depth: number): unknown {
  if (depth > MAX_DEPTH) throw malformed();
  skipWhitespace(cursor);
  const char = cursor.text[cursor.index];
  if (char === "{") return parseObject(cursor, depth);
  if (char === "[") return parseArray(cursor, depth);
  if (char === '"') return parseString(cursor);
  for (const [literal, value] of LITERALS) {
    if (cursor.text.startsWith(literal, cursor.index)) {
      cursor.index += literal.length;
      return value;
    }
  }
  return parseNumber(cursor);
}

function parseObject(cursor: Cursor, depth: number): Record<string, unknown> {
  const result = Object.create(null) as Record<string, unknown>;
  cursor.index += 1;
  if (consume(cursor, "}")) return result;
  do {
    skipWhitespace(cursor);
    if (cursor.text[cursor.index] !== '"') throw malformed();
    const key = parseString(cursor);
    if (Object.hasOwn(result, key)) throw new Error("repeated field in JSON body");
    expect(cursor, ":");
    result[key] = parseValue(cursor, depth + 1);
  } while (consume(cursor, ","));
  expect(cursor, "}");
  return result;
}

function parseArray(cursor: Cursor, depth: number): unknown[] {
  const result: unknown[] = [];
  cursor.index += 1;
  if (consume(cursor, "]")) return result;
  do {
    result.push(parseValue(cursor, depth + 1));
  } while (consume(cursor, ","));
  expect(cursor, "]");
  return result;
}

function parseString(cursor: Cursor): string {
  let result = "";
  cursor.index += 1;
  for (;;) {
    const char = cursor.text[cursor.index];
    if (char === undefined || char < " ") throw malformed();
    cursor.index += 1;
    if (char === '"') return result;
    result += char === "\\" ? parseEscape(cursor) : char;
  }
}

function parseEscape(cursor: Cursor): string {
  const code = cursor.text[cursor.index];
  cursor.index += 1;
  if (code !== undefined && Object.hasOwn(ESCAPES, code)) return ESCAPES[code] ?? "";
  if (code !== "u") throw malformed();
  const hex = cursor.text.slice(cursor.index, cursor.index + 4);
  if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw malformed();
  cursor.index += 4;
  return String.fromCharCode(Number.parseInt(hex, 16));
}

function parseNumber(cursor: Cursor): number {
  NUMBER_PATTERN.lastIndex = cursor.index;
  const match = NUMBER_PATTERN.exec(cursor.text);
  if (match === null) throw malformed();
  cursor.index += match[0].length;
  return Number(match[0]);
}

function consume(cursor: Cursor, char: string): boolean {
  skipWhitespace(cursor);
  if (cursor.text[cursor.index] !== char) return false;
  cursor.index += 1;
  return true;
}

function expect(cursor: Cursor, char: string): void {
  if (!consume(cursor, char)) throw malformed();
}

function skipWhitespace(cursor: Cursor): void {
  while (/[ \t\n\r]/.test(cursor.text[cursor.index] ?? "")) cursor.index += 1;
}

function malformed(): Error {
  return new Error("malformed JSON body");
}
