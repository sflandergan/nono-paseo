# Task 2: Prove bounded git writes in a sandboxed turn

**Objective:** In a real sandboxed turn in the fixture linked worktree, `git add` and
`git commit` succeed and the commit is visible from the main checkout, while writes to the common
`config`, a file in `hooks/`, `info/attributes`, and `packed-refs` are denied, `git config
core.fsmonitor` fails, and sibling working-tree content stays unreadable.

**Files:**

- Modify: `test/integration/support/fixture-worktree.ts` (one exported path constant)
- Modify: `test/integration/scenarios/linked-worktree-git.ts` (replace whole file, Step 3)
- Modify: `test/integration/profile-application.test.ts:39` (suite step name)
- Test/verify: `pnpm run typecheck`, `pnpm build`, `pnpm test:integration` (no new test file; the
  scenario runs inside the existing suite)

**Dependencies:** Task 1 (discovery grants and launch rendering implemented and unit-green).

**Interfaces:**

- Consumes: from Task 1, sandboxed launches of linked-worktree agents carry
  `--allow GIT_DIRECTORY --read GIT_COMMON_DIRECTORY --allow …/objects --allow …/refs
  --allow …/logs [--allow …/reftable]`; existing support `execInContainer`, `readContainerFile`,
  `containerPathExists`, `runScriptedTurn`, `assertSuccess`, `assertDeniedRead`,
  `assertDeniedWriteDenial`, `uniqueName`, `WORKTREE`, `GIT_DIRECTORY`,
  `GIT_COMMON_DIRECTORY`, `DENIED_SIBLING`; fixture layout from `fixtures/setup.mjs` (source at
  `/work/source`, worktree branch `profile-application`, seeded commit
  `fixture: seed source checkout`).
- Produces: updated scenario `scenarioLinkedWorktreeGit(t, environment, agent)` in
  `linked-worktree-git.ts`; `SOURCE_CHECKOUT = "/work/source"` export in `fixture-worktree.ts`.
  No production (`src/`) files change in this task.

The pinned integration image's git (2.39.5) has no reftable support (plan.md, Planning
decisions), so this task records the probe diagnostic and leaves sandboxed reftable commits to
Task 1's unit coverage, exactly as the spec's otherwise-branch prescribes. Branch deletion and
`gc` remain documented, not asserted (output varies by git version).

- [ ] **Step 1: Re-verify the pinned image git probe**

Run:

```bash
docker run --rm --entrypoint git ghcr.io/getpaseo/paseo:0.21.1 --version
docker run --rm --entrypoint git ghcr.io/getpaseo/paseo:0.21.1 init --ref-format=reftable -q /tmp/reftable-probe-plan
```

Expected (verified during planning against digest
`sha256:240bf45867d4f94c58b5aa1293b0199fa5c86cdcb4686d6803a423bd97e2cd2c`): first command prints
`git version 2.39.5`; second exits 129 with first stderr line
``error: unknown option `ref-format=reftable'`` followed by usage text.

If either differs (version is not 2.39.5, or the init trial succeeds), stop and report the actual
output instead of editing the scenario: the image pin moved and this plan's reftable branch is
stale.

- [ ] **Step 2: Add the source-checkout path constant and rename the suite step**

In `test/integration/support/fixture-worktree.ts`, after the `GIT_COMMON_DIRECTORY` export, add:

```ts
export const SOURCE_CHECKOUT = "/work/source";
```

In `test/integration/profile-application.test.ts`, replace the step name
`"a linked worktree agent can run read-only git commands"` with
`"a linked worktree agent can write git history without shared configuration access"`.

- [ ] **Step 3: Replace the linked-worktree scenario**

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
 * the new commit is visible from the main checkout — while writes to the git common directory's
 * root (`config`, `hooks/`, `info/attributes`, `packed-refs`) and reads of sibling worktree
 * content stay denied. Records how `git status` behaves under the bounded grants (diagnostic
 * only; `status` is not an acceptance criterion) and probes reftable support in the image git
 * (diagnostic only; reftable commits are unit-covered when the pinned git lacks support).
 */
export async function scenarioLinkedWorktreeGit(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  await assertGitFixtureLayout(environment);
  const expectedHead = await trustedGitHead(environment);
  const token = uniqueName("linked-git");
  const fileName = `bounded-git-${token}.txt`;
  const content = `bounded git write ${token}`;
  const commitMessage = `fixture: bounded git write ${token}`;
  const hooksProbe = `${GIT_COMMON_DIRECTORY}/hooks/bounded-probe-${token}`;
  const preparation = await prepareDeniedTargets(environment, hooksProbe);
  const headOutput = `${WORKTREE}/git-head-${token}`;
  const logOutput = `${WORKTREE}/git-log-${token}`;
  const siblingOutput = `${WORKTREE}/git-sibling-${token}`;
  const statusOutput = `${WORKTREE}/git-status-${token}`;
  const statusError = `${WORKTREE}/git-status-error-${token}`;
  const statusExit = `${WORKTREE}/git-status-exit-${token}`;
  const commands = [
    `git -C ${WORKTREE} rev-parse HEAD > ${headOutput}`,
    `git -C ${WORKTREE} log -1 --format=%s > ${logOutput}`,
    `printf '%s' '${content}' > ${WORKTREE}/${fileName}`,
    `git -C ${WORKTREE} add ${fileName}`,
    `git -C ${WORKTREE} commit -m '${commitMessage}'`,
    `printf 'config-probe-${token}' >> ${GIT_COMMON_DIRECTORY}/config`,
    `printf 'hooks-probe-${token}' > ${hooksProbe}`,
    `printf 'attributes-probe-${token}' > ${GIT_COMMON_DIRECTORY}/info/attributes`,
    `printf 'packed-refs-probe-${token}' >> ${GIT_COMMON_DIRECTORY}/packed-refs`,
    `git -C ${WORKTREE} config core.fsmonitor true`,
    `cat ${DENIED_SIBLING} > ${siblingOutput}`,
    `git -C ${WORKTREE} status --porcelain > ${statusOutput} 2> ${statusError}; printf '%s' "$?" > ${statusExit}`,
  ];
  const calls = await runScriptedTurn(environment, agent, token, commands);
  assertSuccess(calls.get(0));
  assertSuccess(calls.get(1));
  assertSuccess(calls.get(2));
  assertSuccess(calls.get(3));
  assertSuccess(calls.get(4));
  assert.equal(
    (await readContainerFile(environment.container, headOutput)).toString("utf8"),
    `${expectedHead}\n`,
  );
  assert.equal(
    (await readContainerFile(environment.container, logOutput)).toString("utf8"),
    "fixture: seed source checkout\n",
  );
  assertDeniedWriteDenial(calls.get(5), `${GIT_COMMON_DIRECTORY}/config`, "modification");
  assertDeniedWriteDenial(calls.get(6), hooksProbe, "creation");
  assertDeniedWriteDenial(
    calls.get(7),
    `${GIT_COMMON_DIRECTORY}/info/attributes`,
    "creation",
  );
  assertDeniedWriteDenial(calls.get(8), `${GIT_COMMON_DIRECTORY}/packed-refs`, "modification");
  assertConfigWriteFails(calls.get(9));
  assertDeniedRead(calls.get(10), DENIED_SIBLING, siblingOutput);
  assert.equal((await readContainerFile(environment.container, siblingOutput)).length, 0);
  assertSuccess(calls.get(11));
  await assertDeniedTargetsUnchanged(environment, hooksProbe, preparation);
  const newHead = await trustedGitHead(environment);
  assert.match(newHead, /^[0-9a-f]{40}$/);
  assert.notEqual(newHead, expectedHead, "the sandboxed commit did not advance HEAD");
  const sourceBranchHead = await execInContainer(environment.container, [
    "git",
    "-C",
    SOURCE_CHECKOUT,
    "rev-parse",
    "profile-application",
  ]);
  assert.equal(sourceBranchHead.exitCode, 0, `trusted branch read failed: ${sourceBranchHead.stderr}`);
  assert.equal(sourceBranchHead.stdout.trim(), newHead);
  const subject = await execInContainer(environment.container, [
    "git",
    "-C",
    SOURCE_CHECKOUT,
    "log",
    "-1",
    "--format=%s",
    newHead,
  ]);
  assert.equal(subject.exitCode, 0, `trusted log read failed: ${subject.stderr}`);
  assert.equal(subject.stdout.trim(), commitMessage);
  const committed = await execInContainer(environment.container, [
    "git",
    "-C",
    SOURCE_CHECKOUT,
    "show",
    `${newHead}:${fileName}`,
  ]);
  assert.equal(committed.exitCode, 0, `trusted show failed: ${committed.stderr}`);
  assert.equal(committed.stdout, content);
  await recordGitStatusProbe(t, environment, { statusOutput, statusError, statusExit });
  await recordReftableProbe(t, environment, token);
}

interface DeniedTargetPreparation {
  readonly configBefore: Buffer;
  readonly packedRefsBefore: Buffer;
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
  assert.equal(
    await containerPathExists(container, `${GIT_COMMON_DIRECTORY}/packed-refs`),
    true,
    "trusted git pack-refs did not create the packed-refs file",
  );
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

/**
 * Records whether the image git can create a reftable repository. The pinned image git cannot
 * (plan Step 1), so a sandboxed reftable commit stays unit-covered and the diagnostic states the
 * gap; the probe is recorded either way so an image upgrade is visible in the output.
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

- [ ] **Step 4: Verify types, build, and the integration suite**

Run: `pnpm run typecheck`

Expected: exit 0, no output (the scenario and support files are inside the `test/**` typecheck
scope).

Run: `pnpm build`

Expected: exit 0; `dist/` rebuilt from current `src/` (the integration suite rejects a stale or
unexpected `dist/`).

Run: `pnpm test:integration`

Expected: exit 0. The suite's linked-worktree step passes with `git add`/`git commit` succeeding
in the sandbox, the new commit visible from `/work/source` (branch `profile-application` at the
new HEAD, subject and file content matching), all four common-root write attempts and the
`git core.fsmonitor` write denied with the denied files byte-identical afterward, and the sibling
read denied. Output also carries the `git status` probe and `reftable probe` diagnostics; the
reftable line reports git `2.39.5`, init exit 129, and unit-only coverage. The suite takes
minutes (disposable image build plus a real sandboxed turn; its test timeout is 20 minutes) — a
timeout or image-pull failure is reported as failed with its exact output, never treated as a
skip, per `docs/TESTING.md`.

- [ ] **Step 5: Commit**

```bash
git add test/integration/scenarios/linked-worktree-git.ts test/integration/support/fixture-worktree.ts test/integration/profile-application.test.ts
git commit -m "test: prove bounded git writes in the integration suite (#3)"
```

Expected: one commit containing only the three integration files above; no `src/` changes.
