import assert from "node:assert/strict";
import test from "node:test";
import { createLineSplitter } from "../../../src/runtime-security/docker-access/text-lines.ts";

/** Splitting a byte stream into lines of limited length. */

test("a line that arrives in two chunks is returned once it is complete", () => {
  const splitter = createLineSplitter(1_024);
  assert.deepEqual(splitter.push(Buffer.from("open")), []);
  assert.deepEqual(splitter.push(Buffer.from("\nstored\n")), ["open", "stored"]);
});

test("a line longer than 1,024 characters is left out and the line after it is returned", () => {
  const splitter = createLineSplitter(1_024);
  assert.deepEqual(splitter.push(Buffer.from(`${"x".repeat(1_025)}\nafter\n`)), ["after"]);
});
