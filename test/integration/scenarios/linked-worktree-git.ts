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
  type ScriptedTurnCalls,
  type ToolCallResult,
} from "../support/sandboxed-turn.ts";

/**
 * Proves a sandboxed agent in a linked worktree can add and commit through its bounded grants —
 * the new commit is visible from the main checkout — while writes to the shared git configuration
 * and `packed-refs` in the git common directory's root, and reads of sibling worktree content, stay
 * denied. `git status` succeeds under the bounded grants; only whether the image git supports
 * reftable is a diagnostic.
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
  await assertGitReadsSucceed(environment, calls, expectedHead, probe);
  assertProbeCommitSucceeds(calls);
  assertCommonRootWritesDenied(calls, probe);
  assertDeniedRead(calls.readSibling, DENIED_SIBLING, probe.siblingOutput);
  assert.equal((await readContainerFile(environment.container, probe.siblingOutput)).length, 0);
  assertSuccess(calls.recordStatus);
  await assertDeniedTargetsUnchanged(environment, probe.hooksProbe, preparation);
  await assertCommitVisibleFromSourceCheckout(environment, expectedHead, probe);
  await assertGitStatusSucceeds(t, environment, probe);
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

type BoundedGitCommandName = keyof ReturnType<typeof boundedGitCommands>;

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

/** The scripted turn's commands, keyed by what each command proves. */
function boundedGitCommands(probe: BoundedGitProbe) {
  return {
    readHead: `git -C ${WORKTREE} rev-parse HEAD > ${probe.headOutput}`,
    readLastCommitSubject: `git -C ${WORKTREE} log -1 --format=%s > ${probe.logOutput}`,
    writeProbeFile: `printf '%s' '${probe.content}' > ${WORKTREE}/${probe.fileName}`,
    addProbeFile: `git -C ${WORKTREE} add ${probe.fileName}`,
    commitProbeFile: `git -C ${WORKTREE} commit -m '${probe.commitMessage}'`,
    appendCommonConfig: `printf 'config-probe-${probe.token}' >> ${GIT_COMMON_DIRECTORY}/config`,
    createHook: `printf 'hooks-probe-${probe.token}' > ${probe.hooksProbe}`,
    createInfoAttributes: `printf 'attributes-probe-${probe.token}' > ${GIT_COMMON_DIRECTORY}/info/attributes`,
    appendPackedRefs: `printf 'packed-refs-probe-${probe.token}' >> ${GIT_COMMON_DIRECTORY}/packed-refs`,
    setFsmonitorConfig: `git -C ${WORKTREE} config core.fsmonitor true`,
    readSibling: `cat ${DENIED_SIBLING} > ${probe.siblingOutput}`,
    recordStatus: `git -C ${WORKTREE} status --porcelain > ${probe.statusOutput} 2> ${probe.statusError}; printf '%s' "$?" > ${probe.statusExit}`,
  };
}

async function assertGitReadsSucceed(
  environment: Environment,
  calls: ScriptedTurnCalls<BoundedGitCommandName>,
  expectedHead: string,
  probe: BoundedGitProbe,
): Promise<void> {
  assertSuccess(calls.readHead);
  assertSuccess(calls.readLastCommitSubject);
  assert.equal(
    (await readContainerFile(environment.container, probe.headOutput)).toString("utf8"),
    `${expectedHead}\n`,
  );
  assert.equal(
    (await readContainerFile(environment.container, probe.logOutput)).toString("utf8"),
    "fixture: seed source checkout\n",
  );
}

function assertProbeCommitSucceeds(calls: ScriptedTurnCalls<BoundedGitCommandName>): void {
  assertSuccess(calls.writeProbeFile);
  assertSuccess(calls.addProbeFile);
  assertSuccess(calls.commitProbeFile);
}

function assertCommonRootWritesDenied(
  calls: ScriptedTurnCalls<BoundedGitCommandName>,
  probe: BoundedGitProbe,
): void {
  assertDeniedWriteDenial(
    calls.appendCommonConfig,
    `${GIT_COMMON_DIRECTORY}/config`,
    "modification",
  );
  assertDeniedWriteDenial(calls.createHook, probe.hooksProbe, "creation");
  assertDeniedWriteDenial(
    calls.createInfoAttributes,
    `${GIT_COMMON_DIRECTORY}/info/attributes`,
    "creation",
  );
  assertDeniedWriteDenial(
    calls.appendPackedRefs,
    `${GIT_COMMON_DIRECTORY}/packed-refs`,
    "modification",
  );
  assertConfigWriteFails(calls.setFsmonitorConfig);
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
    "The sandboxed turn modified the shared git configuration file config in the git common directory.",
  );
  assert.deepEqual(
    await readContainerFile(container, `${GIT_COMMON_DIRECTORY}/packed-refs`),
    preparation.packedRefsBefore,
    "The sandboxed turn modified packed-refs in the git common directory.",
  );
  assert.equal(
    await containerPathExists(container, hooksProbe),
    false,
    "The sandboxed turn created a hook in the git common directory.",
  );
  assert.equal(
    await containerPathExists(container, `${GIT_COMMON_DIRECTORY}/info/attributes`),
    false,
    "The sandboxed turn created info/attributes in the git common directory.",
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

async function assertGitStatusSucceeds(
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
  assert.equal(exitCode, 0, `git status failed in the sandboxed linked worktree: ${stderr}`);
  assert.doesNotMatch(stderr, /Permission denied/, `git status hit a denied path: ${stderr}`);
  assert.equal(
    stdout.includes(probe.fileName),
    false,
    `git status still lists the committed probe file: ${stdout}`,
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
