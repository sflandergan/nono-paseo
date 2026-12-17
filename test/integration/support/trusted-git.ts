import assert from "node:assert/strict";
import { execInContainer } from "./commands.ts";
import type { Environment } from "./environment.ts";

/**
 * Runs git outside the sandbox, as the trusted container user, so scenarios can observe what a
 * sandboxed agent changed without trusting the agent's own output.
 */

/** Runs trusted git in `directory` and returns its stdout; fails on a nonzero exit. */
export async function trustedGit(
  environment: Environment,
  directory: string,
  args: readonly string[],
): Promise<string> {
  const result = await execInContainer(environment.container, ["git", "-C", directory, ...args]);
  assert.equal(
    result.exitCode,
    0,
    `trusted git ${args.join(" ")} failed in ${directory}: ${result.stderr}`,
  );
  return result.stdout;
}
