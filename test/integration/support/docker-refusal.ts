import assert from "node:assert/strict";
import type { ToolCallResult } from "./sandboxed-turn.ts";

// Assertion helper shared by integration scenarios that expect sandboxed Docker commands to be
// refused by the plugin.

/**
 * Asserts a sandboxed Docker command failed with a refusal matching `refusal`. The pattern
 * includes the `nono-paseo:` prefix the proxy puts in every refusal message, so the single match
 * proves both that the plugin refused the command and why; separate matches for the prefix and
 * the reason could each pass on unrelated parts of the output.
 */
export function assertDockerRefused(
  call: ToolCallResult | undefined,
  label: string,
  refusal: RegExp,
): void {
  assert.ok(call, `missing tool call for ${label}`);
  assert.notEqual(call.exitCode, 0, `expected Docker to refuse ${label}: ${call.output}`);
  assert.match(
    call.output,
    refusal,
    `expected Docker to refuse ${label} with ${refusal}: ${call.output}`,
  );
}
