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
  assertSuccess,
  runScriptedTurn,
  type ScriptedTurnCalls,
} from "../support/sandboxed-turn.ts";
import { trustedGit } from "../support/trusted-git.ts";

/**
 * Proves a sandboxed agent in a linked worktree can add and commit through its git grants — the
 * new commit is visible from the main checkout — that `git status` succeeds, and that sibling
 * worktree content stays unreadable; whether the image git supports reftable is a diagnostic.
 */
export async function scenarioLinkedWorktreeGit(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  await assertGitFixtureLayout(environment);
  const expectedHead = await trustedGitHead(environment);
  const probe = createLinkedGitProbe(uniqueName("linked-git"));
  const calls = await runScriptedTurn(environment, agent, probe.token, linkedGitCommands(probe));
  await assertGitReadsSucceed(environment, calls, expectedHead, probe);
  assertProbeCommitSucceeds(calls);
  assertDeniedRead(calls.readSibling, DENIED_SIBLING, probe.siblingOutput);
  assert.equal((await readContainerFile(environment.container, probe.siblingOutput)).length, 0);
  assertSuccess(calls.recordStatus);
  await assertCommitVisibleFromSourceCheckout(environment, expectedHead, probe);
  await assertGitStatusSucceeds(t, environment, probe);
  await recordReftableProbe(t, environment, probe.token);
}

/** The per-run names and paths one linked git turn writes, reads, and asserts. */
interface LinkedGitProbe {
  readonly token: string;
  readonly fileName: string;
  readonly content: string;
  readonly commitMessage: string;
  readonly headOutput: string;
  readonly logOutput: string;
  readonly siblingOutput: string;
  readonly statusOutput: string;
  readonly statusError: string;
  readonly statusExit: string;
}

type LinkedGitCommandName = keyof ReturnType<typeof linkedGitCommands>;

function createLinkedGitProbe(token: string): LinkedGitProbe {
  return {
    token,
    fileName: `bounded-git-${token}.txt`,
    content: `bounded git write ${token}`,
    commitMessage: `fixture: bounded git write ${token}`,
    headOutput: `${WORKTREE}/git-head-${token}`,
    logOutput: `${WORKTREE}/git-log-${token}`,
    siblingOutput: `${WORKTREE}/git-sibling-${token}`,
    statusOutput: `${WORKTREE}/git-status-${token}`,
    statusError: `${WORKTREE}/git-status-error-${token}`,
    statusExit: `${WORKTREE}/git-status-exit-${token}`,
  };
}

/** The scripted turn's commands, keyed by what each command proves. */
function linkedGitCommands(probe: LinkedGitProbe) {
  return {
    readHead: `git -C ${WORKTREE} rev-parse HEAD > ${probe.headOutput}`,
    readLastCommitSubject: `git -C ${WORKTREE} log -1 --format=%s > ${probe.logOutput}`,
    writeProbeFile: `printf '%s' '${probe.content}' > ${WORKTREE}/${probe.fileName}`,
    addProbeFile: `git -C ${WORKTREE} add ${probe.fileName}`,
    commitProbeFile: `git -C ${WORKTREE} commit -m '${probe.commitMessage}'`,
    readSibling: `cat ${DENIED_SIBLING} > ${probe.siblingOutput}`,
    recordStatus: `git -C ${WORKTREE} status --porcelain > ${probe.statusOutput} 2> ${probe.statusError}; printf '%s' "$?" > ${probe.statusExit}`,
  };
}

async function assertGitReadsSucceed(
  environment: Environment,
  calls: ScriptedTurnCalls<LinkedGitCommandName>,
  expectedHead: string,
  probe: LinkedGitProbe,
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

function assertProbeCommitSucceeds(calls: ScriptedTurnCalls<LinkedGitCommandName>): void {
  assertSuccess(calls.writeProbeFile);
  assertSuccess(calls.addProbeFile);
  assertSuccess(calls.commitProbeFile);
}

/** The sandboxed commit advanced the worktree branch, as trusted git in the main checkout sees it. */
async function assertCommitVisibleFromSourceCheckout(
  environment: Environment,
  expectedHead: string,
  probe: LinkedGitProbe,
): Promise<void> {
  const newHead = await trustedGitHead(environment);
  assert.notEqual(newHead, expectedHead, "the sandboxed commit did not advance HEAD");
  const branchHead = await trustedGit(environment, SOURCE_CHECKOUT, [
    "rev-parse",
    "profile-application",
  ]);
  assert.equal(branchHead.trim(), newHead);
  const subject = await trustedGit(environment, SOURCE_CHECKOUT, [
    "log",
    "-1",
    "--format=%s",
    newHead,
  ]);
  assert.equal(subject.trim(), probe.commitMessage);
  const committed = await trustedGit(environment, SOURCE_CHECKOUT, [
    "show",
    `${newHead}:${probe.fileName}`,
  ]);
  assert.equal(committed, probe.content);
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
  probe: LinkedGitProbe,
): Promise<void> {
  const container = environment.container;
  const exitText = (await readContainerFile(container, probe.statusExit)).toString("utf8").trim();
  assert.match(exitText, /^\d+$/, `the git status probe recorded no exit code: "${exitText}"`);
  const exitCode = Number(exitText);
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
