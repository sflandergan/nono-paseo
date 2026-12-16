import assert from "node:assert/strict";
import test from "node:test";
import { parseStrictJson } from "../../../src/runtime-security/docker-access/strict-json.ts";

test("a repeated field at any depth is rejected", () => {
  assert.throws(() => parseStrictJson('{"a":1,"a":2}'));
  assert.throws(() => parseStrictJson('{"outer":{"Privileged":false,"Privileged":true}}'));
});

test("text after the JSON document is rejected", () => {
  assert.throws(() => parseStrictJson('{"a":1} {"a":2}'));
});

test("a field named __proto__ stays an ordinary field", () => {
  const value = parseStrictJson('{"__proto__":{"Privileged":true}}') as Record<string, unknown>;
  assert.equal(Object.hasOwn(value, "__proto__"), true);
  assert.equal((value as { Privileged?: unknown }).Privileged, undefined);
});

test("input nested deeper than 100 levels is rejected", () => {
  assert.throws(() => parseStrictJson(`${"[".repeat(102)}${"]".repeat(102)}`));
});

test("escaped characters and numbers are read like the standard parser", () => {
  const text = '{"s":"a\\"b\\\\c\\u00e9\\n","n":[0,-1.5,2e3],"t":true,"f":false,"z":null}';
  assert.equal(JSON.stringify(parseStrictJson(text)), JSON.stringify(JSON.parse(text)));
});

test("a malformed document is rejected without echoing its content", () => {
  assert.throws(
    () => parseStrictJson('{"secret":'),
    (error: unknown) => {
      return error instanceof Error && !error.message.includes("secret");
    },
  );
});

test("a field repeated with the same value is refused", () => {
  assert.throws(() => parseStrictJson('{"a":1,"a":1}'), /repeated field in JSON body/);
});

test("an escaped spelling of a repeated field is refused", () => {
  assert.throws(() => parseStrictJson('{"a":1,"\\u0061":1}'), /repeated field in JSON body/);
});

test("an equal-value repeated field at depth is refused", () => {
  assert.throws(() => parseStrictJson('{"outer":{"a":1,"a":1}}'), /repeated field in JSON body/);
});

test("the same field in distinct nested objects is allowed", () => {
  const text = '{"a":{"a":1},"b":{"a":2}}';
  assert.equal(JSON.stringify(parseStrictJson(text)), text);
});

test("key-like text inside a string is not a repeated field", () => {
  const text = '{"s":"{\\"a\\":1,\\"a\\":1}"}';
  assert.equal(JSON.stringify(parseStrictJson(text)), text);
});

test("very deep nesting is refused without exhausting the stack", () => {
  const text = `${"[".repeat(5000)}${"]".repeat(5000)}`;
  assert.throws(() => parseStrictJson(text), /malformed JSON body/);
});
