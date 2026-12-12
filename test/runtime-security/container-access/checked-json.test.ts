import assert from "node:assert/strict";
import test from "node:test";
import { parseCheckedJson } from "../../../src/runtime-security/container-access/checked-json.ts";

test("a repeated field at any depth is rejected", () => {
  assert.throws(() => parseCheckedJson('{"a":1,"a":2}'));
  assert.throws(() => parseCheckedJson('{"outer":{"Privileged":false,"Privileged":true}}'));
});

test("text after the JSON document is rejected", () => {
  assert.throws(() => parseCheckedJson('{"a":1} {"a":2}'));
});

test("a field named __proto__ stays an ordinary field", () => {
  const value = parseCheckedJson('{"__proto__":{"Privileged":true}}') as Record<string, unknown>;
  assert.equal(Object.hasOwn(value, "__proto__"), true);
  assert.equal((value as { Privileged?: unknown }).Privileged, undefined);
});

test("input nested deeper than 100 levels is rejected", () => {
  assert.throws(() => parseCheckedJson(`${"[".repeat(102)}${"]".repeat(102)}`));
});

test("escaped characters and numbers are read like the standard parser", () => {
  const text = '{"s":"a\\"b\\\\c\\u00e9\\n","n":[0,-1.5,2e3],"t":true,"f":false,"z":null}';
  assert.equal(JSON.stringify(parseCheckedJson(text)), JSON.stringify(JSON.parse(text)));
});

test("a malformed document is rejected without echoing its content", () => {
  assert.throws(() => parseCheckedJson('{"secret":'), (error: unknown) => {
    return error instanceof Error && !error.message.includes("secret");
  });
});
