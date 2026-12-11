# Task 03 — Prove sandboxed git in the integration suite

**Objective:** Add a Docker integration scenario proving a sandboxed agent in the fixture linked worktree can run `git rev-parse HEAD` and `git log`, update the exact-grant assertions for the two added read grants, and record the observed `git status` behaviour under read-only grants for Task 04.

**Dependencies:** Task 02 (the launch vector now carries a `--read` for the git directory and one for the git common directory of a linked worktree).

**Files:**

- Modify: `test/integration/support/fixture-worktree.ts:1-14`
- Modify: `test/integration/support/nono-policy.ts:6`, `test/integration/support/nono-policy.ts:98-124`
- Create: `test/integration/scenarios/linked-worktree-git.ts`
- Modify: `test/integration/profile-application.test.ts:1-52`

**Interfaces:**

- Consumes: the `--read` grants Task 02 emits, in the order it emits them (OpenCode runtime directory, git directory, git common directory), which `assertLaunchGrants` compares as an exact list; `runScriptedTurn(environment, agent, token, commands)` and `assertSuccess(call)` from `test/integration/support/sandboxed-turn.ts`; `execInContainer` / `readContainerFile` from `test/integration/support/commands.ts`; `WORKTREE` from `fixture-worktree.ts`. The fixture layout from `test/integration/fixtures/setup.mjs` (source checkout `/work/source`, linked worktree `/work/worktrees/agent` on branch `profile-application`, seed commit message `fixture: seed source checkout`).
- Produces: exported constants `GIT_DIRECTORY = "/work/source/.git/worktrees/agent"` and `GIT_COMMON_DIRECTORY = "/work/source/.git"` in `fixture-worktree.ts`; `scenarioLinkedWorktreeGit(t: TestContext, environment: Environment, agent: PaseoAgentHandle): Promise<void>` in `scenarios/linked-worktree-git.ts`; a `t.diagnostic` JSON line beginning `linked worktree git status probe:` with fields `exitCode` (number), `stdout`, `stderr` (each truncated to 500 characters) — Task 04 consumes this diagnostic. No change to `setup.mjs` is needed: it already builds the real linked worktree, and the scenario asserts the constants against the fixture's actual `.git` file contents before trusting them.

- [ ] **Step 1: Add the git path constants, the scenario, and its registration**

In `test/integration/support/fixture-worktree.ts`, replace lines 3–9:

```ts
export const FIXTURE_MODEL_PORT = 45123;
export const WORKTREE = "/work/worktrees/agent";
export const DENIED_HOME = "/home/paseo/denied-home.txt";
export const DENIED_SIBLING = "/work/sibling/denied-sibling.txt";
export const HOME_LINK = `${WORKTREE}/home-link.txt`;
export const TMP_LINK = `${WORKTREE}/tmp-link.txt`;
export const PROVIDER = "opencode/fixture/scripted";
```

with:

```ts
export const FIXTURE_MODEL_PORT = 45123;
export const WORKTREE = "/work/worktrees/agent";
export const GIT_DIRECTORY = "/work/source/.git/worktrees/agent";
export const GIT_COMMON_DIRECTORY = "/work/source/.git";
export const DENIED_HOME = "/home/paseo/denied-home.txt";
export const DENIED_SIBLING = "/work/sibling/denied-sibling.txt";
export const HOME_LINK = `${WORKTREE}/home-link.txt`;
export const TMP_LINK = `${WORKTREE}/tmp-link.txt`;
export const PROVIDER = "opencode/fixture/scripted";
```

Create `test/integration/scenarios/linked-worktree-git.ts` with exactly this content:

```ts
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
    "git", "-C", WORKTREE, "rev-parse", "HEAD",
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
```

In `test/integration/profile-application.test.ts`, add the import after the `scenarioAllowedWorktree` import (line 6):

```ts
import { scenarioLinkedWorktreeGit } from "./scenarios/linked-worktree-git.ts";
```

And register the step immediately after the allowed-worktree step (lines 34–35), before the denied-paths step:

```ts
  await runStep(t, "a linked worktree agent can run read-only git commands", () =>
    scenarioLinkedWorktreeGit(t, environment, agent));
```

- [ ] **Step 2: Run the integration suite to verify the new scenario passes and the stale grant assertion fails**

Run: `pnpm run typecheck && pnpm test`
Expected: PASS (the new constants and scenario compile; unit tests unchanged).

Run: `pnpm build && pnpm test:integration`
Expected: FAIL at the step `"the Paseo OpenCode plugin asset is readable but not writable"` because `assertLaunchGrants` in `nono-policy.ts` still expects exactly one `--read` grant, while the real launch now carries three. The new step `"a linked worktree agent can run read-only git commands"` runs earlier and must PASS — that is the end-to-end proof that Task 02's grants work against real git. The failure output must show the actual read grants including `/work/source/.git/worktrees/agent` and `/work/source/.git`; anything else (e.g. the git step itself failing) means Task 02's grants or this scenario's commands are wrong — diagnose from the collected container diagnostics before proceeding. If Docker is unavailable, the command fails at container startup: report the exact command and exit code as unavailable per `docs/TESTING.md`; do not treat it as a pass.

- [ ] **Step 3: Update the exact-grant assertions in `nono-policy.ts`**

Change the import on line 6 from

```ts
import { WORKTREE } from "./fixture-worktree.ts";
```

to

```ts
import { GIT_COMMON_DIRECTORY, GIT_DIRECTORY, WORKTREE } from "./fixture-worktree.ts";
```

Replace `assertLaunchGrants` and its JSDoc (lines 98–124):

```ts
/**
 * Asserts that the captured launch grants keep the OpenCode runtime directory read-only:
 * exactly one `--read` grant for it, and no write grant that contains it.
 */
export function assertLaunchGrants(
  grants: LaunchGrants,
  probe: PaseoPluginAssetProbe,
): void {
  assert.deepEqual(
    grants.readOnlyLaunchGrants,
    [probe.runtimeDirectory],
    `the launch must add exactly one read-only grant for the OpenCode runtime directory: ${grants.command}`,
  );
  assert.deepEqual(
    grants.writeGrants,
    [WORKTREE, "/tmp"],
    `unexpected write grants: ${grants.command}`,
  );
  for (const writeGrant of grants.writeGrants) {
    assert.equal(
      isPathWithin(writeGrant, probe.runtimeDirectory),
      false,
      `the OpenCode runtime directory overlaps the write grant ${writeGrant}`,
    );
  }
  assert.equal(probe.runtimeDirectory, OPENCODE_RUNTIME_DIRECTORY);
}
```

with:

```ts
/**
 * Asserts that the captured launch grants keep the OpenCode runtime directory and the linked
 * worktree's git directories read-only: read grants for exactly those three directories, in
 * launch order, and no write grant that contains any of them.
 */
export function assertLaunchGrants(
  grants: LaunchGrants,
  probe: PaseoPluginAssetProbe,
): void {
  const readOnlyDirectories = [probe.runtimeDirectory, GIT_DIRECTORY, GIT_COMMON_DIRECTORY];
  assert.deepEqual(
    grants.readOnlyLaunchGrants,
    readOnlyDirectories,
    `the launch must add read-only grants for the OpenCode runtime directory, the git directory, ` +
      `and the git common directory: ${grants.command}`,
  );
  assert.deepEqual(
    grants.writeGrants,
    [WORKTREE, "/tmp"],
    `unexpected write grants: ${grants.command}`,
  );
  for (const writeGrant of grants.writeGrants) {
    for (const readOnlyDirectory of readOnlyDirectories) {
      assert.equal(
        isPathWithin(writeGrant, readOnlyDirectory),
        false,
        `the read-only directory ${readOnlyDirectory} overlaps the write grant ${writeGrant}`,
      );
    }
  }
  assert.equal(probe.runtimeDirectory, OPENCODE_RUNTIME_DIRECTORY);
}
```

Leave `runNonoProbe` unchanged: probes pass their own explicit trailing grants, and the spec's integration scope for this file is the exact-grant assertions.

- [ ] **Step 4: Run the full gate to verify it passes, and record the probe outcome**

Run: `pnpm run typecheck && pnpm test && pnpm build && pnpm test:integration`
Expected: PASS for every command, including the new `"a linked worktree agent can run read-only git commands"` step and the updated read-only-plugin step.

From the integration output, copy the diagnostic line beginning `linked worktree git status probe:` verbatim into your task report. Task 04's README wording depends on its `exitCode`/`stderr` fields; include the full JSON in the report and in the body of this task's commit (Step 5) so the choice is auditable from the repository history.

Changed-code audit: no production declarations change in this task. The only changed exported declarations are test-support exports (`GIT_DIRECTORY`, `GIT_COMMON_DIRECTORY` constants; `scenarioLinkedWorktreeGit`); confirm no new function-like body over 40 physical lines (`scenarioLinkedWorktreeGit` is ~35 lines including signature) and record the audit outcome in your task report.

- [ ] **Step 5: Commit**

```bash
git add test/integration/support/fixture-worktree.ts test/integration/support/nono-policy.ts test/integration/scenarios/linked-worktree-git.ts test/integration/profile-application.test.ts
git commit -m "test: prove sandboxed read-only git in linked worktrees" -m "linked worktree git status probe: <the JSON copied in Step 4>"
```
