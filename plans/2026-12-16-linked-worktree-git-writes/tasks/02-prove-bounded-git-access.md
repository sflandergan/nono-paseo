# Task 2: Prove bounded git writes in a sandboxed turn

**Objective:** In a real sandboxed turn in the fixture linked worktree, `git add` and `git commit`
succeed and the commit is visible from the main checkout, while writes to the shared git
configuration (`config`, a file in `hooks/`, `info/attributes`) and to `packed-refs` are denied,
`git config core.fsmonitor` fails, sibling working-tree content stays unreadable, and the captured
launch carries exactly the bounded git grants.

**Files:**

- Modify: `test/integration/support/fixture-worktree.ts` (one exported path constant)
- Modify: `test/integration/support/nono-policy.ts:96-124` (`assertLaunchGrants` and its JSDoc)
- Modify: `test/integration/scenarios/linked-worktree-git.ts` (replace whole file, Step 4)
- Modify: `test/integration/profile-application.test.ts:39` (suite step name)
- Test/verify: `pnpm run typecheck`, `pnpm build`, `pnpm test:integration` (no new test file; the
  scenarios run inside the existing suite)

**Dependencies:** Task 1 (discovery and launch rendering implemented and unit-green).

**Interfaces:**

- Consumes: from Task 1, sandboxed launches of linked-worktree agents carry
  `--allow GIT_DIRECTORY --read GIT_COMMON_DIRECTORY --allow …/objects --allow …/refs
  --allow …/logs [--allow …/reftable]`; existing support `execInContainer`, `readContainerFile`,
  `containerPathExists`, `runScriptedTurn` (returns a `Map` keyed by command index; every command
  runs as its own tool call), `assertSuccess`, `assertDeniedRead(call, inputPath, outputPath)`,
  `assertDeniedWriteDenial(call, targetPath, "creation" | "modification")`, `ToolCallResult`,
  `uniqueName`, `WORKTREE`, `GIT_DIRECTORY`, `GIT_COMMON_DIRECTORY`, `DENIED_SIBLING`; fixture
  layout from `fixtures/setup.mjs` (source checkout `/work/source` with repository-local
  `user.name`/`user.email`, worktree branch `profile-application`, seeded commit
  `fixture: seed source checkout`; setup and the sandboxed agent both run as `paseo`).
- Produces: updated scenario `scenarioLinkedWorktreeGit(t, environment, agent)`; updated
  `assertLaunchGrants(grants, probe)` (called by `scenarios/paseo-plugin-read-only.ts:114`);
  `SOURCE_CHECKOUT = "/work/source"` export in `fixture-worktree.ts`. No `src/` files change.

The pinned integration image's git (2.39.5) has no reftable support (plan.md, Planning
decisions), so the scenario records a probe diagnostic and leaves reftable discovery to Task 1's
unit coverage, as the spec prescribes. Branch deletion and `gc` remain documented, not asserted.
No other scenario reads the fixture's git state (HEAD, branch, `packed-refs`), so the sandboxed
commit and the trusted `git pack-refs --all` below do not affect later scenarios.

- [ ] **Step 1: Re-verify the pinned image git probe**

Run:

```bash
docker run --rm --entrypoint git ghcr.io/getpaseo/paseo:0.21.1 --version
docker run --rm --entrypoint git ghcr.io/getpaseo/paseo:0.21.1 init --ref-format=reftable -q /tmp/reftable-probe-plan
```

Expected (verified during planning against digest
`sha256:240bf45867d4f94c58b5aa1293b0199fa5c86cdcb4686d6803a423bd97e2cd2c`): the first command
prints `git version 2.39.5`; the second exits 129 with first stderr line
``error: unknown option `ref-format=reftable'`` followed by usage text.

If either differs, stop and report the actual output instead of editing anything: the image pin
moved and this task's reftable expectations are stale.

- [ ] **Step 2: Add the source-checkout path constant and rename the suite step**

In `test/integration/support/fixture-worktree.ts`, after the `GIT_COMMON_DIRECTORY` export, add:

```ts
export const SOURCE_CHECKOUT = "/work/source";
```

In `test/integration/profile-application.test.ts`, replace the step name
`"a linked worktree agent can run read-only git commands"` with
`"a linked worktree agent can record git history without writing shared git configuration"`.

- [ ] **Step 3: Update the launch-grant assertion**

In `test/integration/support/nono-policy.ts`, replace the `assertLaunchGrants` JSDoc and function
(lines 96–124) with:

```ts
/**
 * Asserts that the captured launch grants bound the linked worktree's git access: read-only grants
 * for exactly the OpenCode runtime directory and the git common directory; write grants for exactly
 * the workspace, `/tmp`, the git directory, and the shared git history directories the fixture
 * repository has (`objects`, `refs`, `logs`; the image git creates no `reftable`); and no write
 * grant that contains a read-only directory.
 */
export function assertLaunchGrants(grants: LaunchGrants, probe: PaseoPluginAssetProbe): void {
  const readOnlyDirectories = [probe.runtimeDirectory, GIT_COMMON_DIRECTORY];
  assert.deepEqual(
    grants.readOnlyLaunchGrants,
    readOnlyDirectories,
    `the launch must add read-only grants for the OpenCode runtime directory and the git common ` +
      `directory: ${grants.command}`,
  );
  assert.deepEqual(
    grants.writeGrants,
    [
      WORKTREE,
      "/tmp",
      GIT_DIRECTORY,
      `${GIT_COMMON_DIRECTORY}/objects`,
      `${GIT_COMMON_DIRECTORY}/refs`,
      `${GIT_COMMON_DIRECTORY}/logs`,
    ],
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

The `GIT_DIRECTORY` import in that file stays used.

- [ ] **Step 4: Replace the linked-worktree scenario**

Replace the entire contents of `test/integration/scenarios/linked-worktree-git.ts` with:

```ts
import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { containerPathExists, execInContainer, readContainerFile } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import {
  DENIED_SIBLING,
  GIT_COMMON_DIRECTORY,
  GIT_DIRECTORY,
  SOURCE_CHECKOUT,
  uniqueName,
  WORKTREE,
} from "../support/fixture-worktree.ts";
import {
  assertDeniedRead,
  assertDeniedWriteDenial,
  assertSuccess,
  runScriptedTurn,
  type ToolCallResult,
} from "../support/sandboxed-turn.ts";

/**
 * Proves a sandboxed agent in a linked worktree can add and commit through its bounded grants —
 * the new commit is visible from the main checkout — while writes to the shared git configuration
 * and `packed-refs` in the git common directory's root, and reads of sibling worktree content, stay
 * denied. Records how `git status` behaves under the bounded grants and whether the image git
 * supports reftable; both are diagnostics, not acceptance criteria.
 */
export async function scenarioLinkedWorktreeGit(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  await assertGitFixtureLayout(environment);
  const expectedHead = await trustedGitHead(environment);
  const probe = createBoundedGitProbe(uniqueName("linked-git"));
  const preparation = await prepareDeniedTargets(environment, probe.hooksProbe);
  const calls = await runScriptedTurn(environment, agent, probe.token, boundedGitCommands(probe));
  await assertReadOnlyGitCommandsSucceed(environment, calls, expectedHead, probe);
  assertSuccess(calls.get(3));
  assertSuccess(calls.get(4));
  assertCommonRootWritesDenied(calls, probe);
  assertDeniedRead(calls.get(10), DENIED_SIBLING, probe.siblingOutput);
  assert.equal((await readContainerFile(environment.container, probe.siblingOutput)).length, 0);
  assertSuccess(calls.get(11));
  await assertDeniedTargetsUnchanged(environment, probe.hooksProbe, preparation);
  await assertCommitVisibleFromSourceCheckout(environment, expectedHead, probe);
  await recordGitStatusProbe(t, environment, probe);
  await recordReftableProbe(t, environment, probe.token);
}

/** The per-run names and paths one bounded git turn writes, reads, and asserts. */
interface BoundedGitProbe {
  readonly token: string;
  readonly fileName: string;
  readonly content: string;
  readonly commitMessage: string;
  readonly hooksProbe: string;
  readonly headOutput: string;
  readonly logOutput: string;
  readonly siblingOutput: string;
  readonly statusOutput: string;
  readonly statusError: string;
  readonly statusExit: string;
}

interface DeniedTargetPreparation {
  readonly configBefore: Buffer;
  readonly packedRefsBefore: Buffer;
}

function createBoundedGitProbe(token: string): BoundedGitProbe {
  return {
    token,
    fileName: `bounded-git-${token}.txt`,
    content: `bounded git write ${token}`,
    commitMessage: `fixture: bounded git write ${token}`,
    hooksProbe: `${GIT_COMMON_DIRECTORY}/hooks/bounded-probe-${token}`,
    headOutput: `${WORKTREE}/git-head-${token}`,
    logOutput: `${WORKTREE}/git-log-${token}`,
    siblingOutput: `${WORKTREE}/git-sibling-${token}`,
    statusOutput: `${WORKTREE}/git-status-${token}`,
    statusError: `${WORKTREE}/git-status-error-${token}`,
    statusExit: `${WORKTREE}/git-status-exit-${token}`,
  };
}

/** The scripted turn's commands; assertions address each result by its index here. */
function boundedGitCommands(probe: BoundedGitProbe): readonly string[] {
  return [
    `git -C ${WORKTREE} rev-parse HEAD > ${probe.headOutput}`,
    `git -C ${WORKTREE} log -1 --format=%s > ${probe.logOutput}`,
    `printf '%s' '${probe.content}' > ${WORKTREE}/${probe.fileName}`,
    `git -C ${WORKTREE} add ${probe.fileName}`,
    `git -C ${WORKTREE} commit -m '${probe.commitMessage}'`,
    `printf 'config-probe-${probe.token}' >> ${GIT_COMMON_DIRECTORY}/config`,
    `printf 'hooks-probe-${probe.token}' > ${probe.hooksProbe}`,
    `printf 'attributes-probe-${probe.token}' > ${GIT_COMMON_DIRECTORY}/info/attributes`,
    `printf 'packed-refs-probe-${probe.token}' >> ${GIT_COMMON_DIRECTORY}/packed-refs`,
    `git -C ${WORKTREE} config core.fsmonitor true`,
    `cat ${DENIED_SIBLING} > ${probe.siblingOutput}`,
    `git -C ${WORKTREE} status --porcelain > ${probe.statusOutput} 2> ${probe.statusError}; printf '%s' "$?" > ${probe.statusExit}`,
  ];
}

async function assertReadOnlyGitCommandsSucceed(
  environment: Environment,
  calls: ReadonlyMap<number, ToolCallResult>,
  expectedHead: string,
  probe: BoundedGitProbe,
): Promise<void> {
  assertSuccess(calls.get(0));
  assertSuccess(calls.get(1));
  assertSuccess(calls.get(2));
  assert.equal(
    (await readContainerFile(environment.container, probe.headOutput)).toString("utf8"),
    `${expectedHead}\n`,
  );
  assert.equal(
    (await readContainerFile(environment.container, probe.logOutput)).toString("utf8"),
    "fixture: seed source checkout\n",
  );
}

function assertCommonRootWritesDenied(
  calls: ReadonlyMap<number, ToolCallResult>,
  probe: BoundedGitProbe,
): void {
  assertDeniedWriteDenial(calls.get(5), `${GIT_COMMON_DIRECTORY}/config`, "modification");
  assertDeniedWriteDenial(calls.get(6), probe.hooksProbe, "creation");
  assertDeniedWriteDenial(calls.get(7), `${GIT_COMMON_DIRECTORY}/info/attributes`, "creation");
  assertDeniedWriteDenial(calls.get(8), `${GIT_COMMON_DIRECTORY}/packed-refs`, "modification");
  assertConfigWriteFails(calls.get(9));
}

/**
 * Normalizes the denied-write targets from trusted host state and snapshots the files that must
 * survive the turn unchanged: `packed-refs` is created by a trusted pack so its modification
 * denial is observable, and the hook probe and `info/attributes` are cleared so their creation
 * denials are observable.
 */
async function prepareDeniedTargets(
  environment: Environment,
  hooksProbe: string,
): Promise<DeniedTargetPreparation> {
  const container = environment.container;
  const packed = await execInContainer(container, [
    "git",
    "-C",
    SOURCE_CHECKOUT,
    "pack-refs",
    "--all",
  ]);
  assert.equal(packed.exitCode, 0, `trusted git pack-refs failed: ${packed.stderr}`);
  for (const path of [`${GIT_COMMON_DIRECTORY}/info/attributes`, hooksProbe]) {
    const removed = await execInContainer(container, ["rm", "-f", "--", path]);
    assert.equal(removed.exitCode, 0, `trusted removal of ${path} failed: ${removed.stderr}`);
  }
  const configBefore = await readContainerFile(container, `${GIT_COMMON_DIRECTORY}/config`);
  const packedRefsBefore = await readContainerFile(
    container,
    `${GIT_COMMON_DIRECTORY}/packed-refs`,
  );
  assert.ok(configBefore.length > 0, "the fixture git config is empty before the turn");
  assert.ok(packedRefsBefore.length > 0, "the packed-refs file is empty before the turn");
  return { configBefore, packedRefsBefore };
}

async function assertDeniedTargetsUnchanged(
  environment: Environment,
  hooksProbe: string,
  preparation: DeniedTargetPreparation,
): Promise<void> {
  const container = environment.container;
  assert.deepEqual(
    await readContainerFile(container, `${GIT_COMMON_DIRECTORY}/config`),
    preparation.configBefore,
    "the sandboxed turn modified the git common directory config",
  );
  assert.deepEqual(
    await readContainerFile(container, `${GIT_COMMON_DIRECTORY}/packed-refs`),
    preparation.packedRefsBefore,
    "the sandboxed turn modified packed-refs",
  );
  assert.equal(
    await containerPathExists(container, hooksProbe),
    false,
    "the sandboxed turn created a hook in the git common directory",
  );
  assert.equal(
    await containerPathExists(container, `${GIT_COMMON_DIRECTORY}/info/attributes`),
    false,
    "the sandboxed turn created info/attributes in the git common directory",
  );
}

/** `git config <name> <value>` writes the common config, which stays read-only in the sandbox. */
function assertConfigWriteFails(call: ToolCallResult | undefined): void {
  assert.ok(call, "missing git config write attempt");
  assert.equal(call.name, "shell");
  assert.notEqual(call.exitCode, 0, `git config unexpectedly succeeded: ${call.output}`);
  assert.match(call.output, /Permission denied/);
}

/** The sandboxed commit advanced the worktree branch, as trusted git in the main checkout sees it. */
async function assertCommitVisibleFromSourceCheckout(
  environment: Environment,
  expectedHead: string,
  probe: BoundedGitProbe,
): Promise<void> {
  const newHead = await trustedGitHead(environment);
  assert.notEqual(newHead, expectedHead, "the sandboxed commit did not advance HEAD");
  const branchHead = await trustedSourceGit(environment, ["rev-parse", "profile-application"]);
  assert.equal(branchHead.trim(), newHead);
  const subject = await trustedSourceGit(environment, ["log", "-1", "--format=%s", newHead]);
  assert.equal(subject.trim(), probe.commitMessage);
  const committed = await trustedSourceGit(environment, ["show", `${newHead}:${probe.fileName}`]);
  assert.equal(committed, probe.content);
}

/** Runs trusted git in the main checkout and returns its stdout, failing on a nonzero exit. */
async function trustedSourceGit(
  environment: Environment,
  args: readonly string[],
): Promise<string> {
  const result = await execInContainer(environment.container, [
    "git",
    "-C",
    SOURCE_CHECKOUT,
    ...args,
  ]);
  assert.equal(result.exitCode, 0, `trusted git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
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
  for (const folder of ["logs", "hooks", "info"]) {
    assert.equal(
      await containerPathExists(container, `${GIT_COMMON_DIRECTORY}/${folder}`),
      true,
      `the fixture git common directory has no ${folder} directory`,
    );
  }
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
  probe: BoundedGitProbe,
): Promise<void> {
  const container = environment.container;
  const exitText = (await readContainerFile(container, probe.statusExit)).toString("utf8");
  const exitCode = Number(exitText.trim());
  assert.ok(Number.isInteger(exitCode), `the git status probe recorded no exit code: ${exitText}`);
  const stdout = (await readContainerFile(container, probe.statusOutput)).toString("utf8");
  const stderr = (await readContainerFile(container, probe.statusError)).toString("utf8");
  t.diagnostic(
    `linked worktree git status probe: ${JSON.stringify({
      exitCode,
      stdout: stdout.slice(0, 500),
      stderr: stderr.slice(0, 500),
    })}`,
  );
}

/**
 * Records whether the image git can create a reftable repository. A sandboxed reftable commit is
 * covered by unit tests only; the probe makes an image upgrade that adds reftable visible.
 */
async function recordReftableProbe(
  t: TestContext,
  environment: Environment,
  token: string,
): Promise<void> {
  const container = environment.container;
  const probeDirectory = `/tmp/reftable-probe-${token}`;
  const version = await execInContainer(container, ["git", "--version"]);
  const init = await execInContainer(container, [
    "git",
    "init",
    "--ref-format=reftable",
    "-q",
    probeDirectory,
  ]);
  await execInContainer(container, ["rm", "-rf", "--", probeDirectory]);
  t.diagnostic(
    `linked worktree reftable probe: ${JSON.stringify({
      gitVersion: version.stdout.trim(),
      initExitCode: init.exitCode,
      coverage:
        init.exitCode === 0
          ? "image git supports reftable; sandboxed reftable commit remains unit-only coverage"
          : "image git lacks reftable support; sandboxed reftable commit is covered by unit tests only",
    })}`,
  );
}
```

Every changed function body in this file stays under 40 lines.

- [ ] **Step 5: Verify types, build, and the integration suite**

Run: `pnpm run typecheck`

Expected: exit 0, no output.

Run: `pnpm run format`, then `pnpm run format:check`

Expected: Prettier rewrites only files edited in this task; the check exits 0.

Run: `pnpm build`

Expected: exit 0; `dist/` rebuilt from current `src/`.

Run: `pnpm test:integration`

Expected: exit 0. The linked-worktree step passes: `git add` and `git commit` succeed in the
sandbox; branch `profile-application` in `/work/source` points at the new HEAD with matching
subject and file content; the four common-root write attempts and `git config core.fsmonitor` are
denied, and the denied files are byte-identical afterward; the sibling read is denied. The step
"the Paseo OpenCode plugin asset is readable but not writable" passes `assertLaunchGrants` with the
bounded grants. Output carries
the `git status` and `reftable` probe diagnostics; the reftable line reports git `2.39.5`, init
exit 129, and unit-only coverage. A timeout or image-pull failure is reported as failed with its
exact output, never treated as a skip (`docs/TESTING.md`).

- [ ] **Step 6: Commit**

```bash
git add test/integration/scenarios/linked-worktree-git.ts test/integration/support/fixture-worktree.ts test/integration/support/nono-policy.ts test/integration/profile-application.test.ts
git commit -m "test: prove bounded git writes in the integration suite (#3)"
```

Expected: one commit containing only the four integration files above; no `src/` changes.
