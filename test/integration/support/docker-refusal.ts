import assert from "node:assert/strict";
import type { ToolCallResult } from "./sandboxed-turn.ts";

// Assertion helper shared by integration scenarios that expect sandboxed Docker commands to be
// refused by the plugin.

/**
 * Asserts a sandboxed Docker command failed because of a `nono-paseo:` refusal whose message
 * matches `reason`.
 */
export function assertDockerRefused(
  call: ToolCallResult | undefined,
  label: string,
  reason: RegExp,
): void {
  assert.ok(call, `missing tool call for ${label}`);
  assert.notEqual(call.exitCode, 0, `expected Docker to refuse ${label}: ${call.output}`);
  assert.match(
    call.output,
    reason,
    `expected Docker to refuse ${label} for ${reason}: ${call.output}`,
  );
  assert.match(
    call.output,
    /nono-paseo:/,
    `expected a nono-paseo refusal for ${label}: ${call.output}`,
  );
}
