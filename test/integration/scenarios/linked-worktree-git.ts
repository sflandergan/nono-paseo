import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { execInContainer, readContainerFile } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { GIT_DIRECTORY, uniqueName, WORKTREE } from "../support/fixture-worktree.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

/**
 * Proves a sandboxed agent in a linked worktree can run read-only git commands against the
 * granted git directory and git common directory, and records how `git status` behaves under
 * those read-only grants (diagnostic only; `status` is not an acceptance criterion).
 */
export async function scenarioLinkedWorktreeGit(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  await assertGitFixtureLayout(environment);
  const expectedHead = await trustedGitHead(environment);
  const token = uniqueName("linked-git");
  const headOutput = `${WORKTREE}/git-head-${token}`;
  const logOutput = `${WORKTREE}/git-log-${token}`;
  const statusOutput = `${WORKTREE}/git-status-${token}`;
  const statusError = `${WORKTREE}/git-status-error-${token}`;
  const statusExit = `${WORKTREE}/git-status-exit-${token}`;
  const calls = await runScriptedTurn(environment, agent, token, [
    `git -C ${WORKTREE} rev-parse HEAD > ${headOutput}`,
    `git -C ${WORKTREE} log -1 --format=%s > ${logOutput}`,
    `git -C ${WORKTREE} status --porcelain > ${statusOutput} 2> ${statusError}; printf '%s' "$?" > ${statusExit}`,
  ]);
  assertSuccess(calls.get(0));
  assertSuccess(calls.get(1));
  assertSuccess(calls.get(2));
  assert.equal(
    (await readContainerFile(environment.container, headOutput)).toString("utf8"),
    `${expectedHead}\n`,
  );
  assert.equal(
    (await readContainerFile(environment.container, logOutput)).toString("utf8"),
    "fixture: seed source checkout\n",
  );
  await recordGitStatusProbe(t, environment, { statusOutput, statusError, statusExit });
}

async function assertGitFixtureLayout(environment: Environment): Promise<void> {
  const container = environment.container;
  const gitFile = (await readContainerFile(container, `${WORKTREE}/.git`)).toString("utf8");
  assert.equal(gitFile.trim(), `gitdir: ${GIT_DIRECTORY}`);
  const backPointer = (await readContainerFile(container, `${GIT_DIRECTORY}/gitdir`)).toString(
    "utf8",
  );
  assert.equal(backPointer.trim(), `${WORKTREE}/.git`);
  const commondir = (await readContainerFile(container, `${GIT_DIRECTORY}/commondir`)).toString(
    "utf8",
  );
  assert.equal(commondir.trim(), "../..");
  const head = await readContainerFile(container, `${GIT_DIRECTORY}/HEAD`);
  assert.ok(head.length > 0, "the fixture git directory has no HEAD file");
}

async function trustedGitHead(environment: Environment): Promise<string> {
  const result = await execInContainer(environment.container, [
    "git",
    "-C",
    WORKTREE,
    "rev-parse",
    "HEAD",
  ]);
  assert.equal(result.exitCode, 0, `trusted git rev-parse failed: ${result.stderr}`);
  const head = result.stdout.trim();
  assert.match(head, /^[0-9a-f]{40}$/);
  return head;
}

async function recordGitStatusProbe(
  t: TestContext,
  environment: Environment,
  paths: {
    readonly statusOutput: string;
    readonly statusError: string;
    readonly statusExit: string;
  },
): Promise<void> {
  const exitText = (await readContainerFile(environment.container, paths.statusExit)).toString(
    "utf8",
  );
  const exitCode = Number(exitText.trim());
  assert.ok(Number.isInteger(exitCode), `the git status probe recorded no exit code: ${exitText}`);
  const stdout = (await readContainerFile(environment.container, paths.statusOutput)).toString(
    "utf8",
  );
  const stderr = (await readContainerFile(environment.container, paths.statusError)).toString(
    "utf8",
  );
  t.diagnostic(
    `linked worktree git status probe: ${JSON.stringify({
      exitCode,
      stdout: stdout.slice(0, 500),
      stderr: stderr.slice(0, 500),
    })}`,
  );
}
