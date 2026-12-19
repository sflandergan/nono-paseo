import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { containerPathExists, readContainerFile } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { SOURCE_CHECKOUT, uniqueName, WORKTREE } from "../support/fixture-worktree.ts";
import {
  assertSuccess,
  runScriptedTurn,
  type ScriptedTurnCalls,
} from "../support/sandboxed-turn.ts";
import { trustedGit } from "../support/trusted-git.ts";

/**
 * Proves a sandboxed agent in a linked worktree can create and switch branches, stash and restore
 * changes, tag, reset, merge, and rebase through its git grants. Each result is read back
 * with trusted git from the main checkout, which shares the repository. The turn works on
 * token-named branches and ends on `profile-application`, the branch later scenarios expect.
 */
export async function scenarioLinkedWorktreeGitOperations(
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const probe = createGitOperationsProbe(uniqueName("linked-ops"));
  const calls = await runScriptedTurn(environment, agent, probe.token, gitOperationCommands(probe));
  assertEveryOperationSucceeded(calls);
  await assertBranchAndStash(environment, probe);
  await assertTagNamesStashedCommit(environment, probe);
  await assertResetAndMerge(environment, probe);
  await assertRebase(environment, probe);
  await assertWorktreeBackOnProfileBranchWithoutSequencerState(environment);
}

/** The per-run branch, tag, file, and message names one operations turn creates and asserts. */
interface GitOperationsProbe {
  readonly token: string;
  readonly featureBranch: string;
  readonly sideBranch: string;
  readonly rebasedBranch: string;
  readonly tag: string;
  readonly featureFile: string;
  readonly sideFile: string;
  readonly rebasedFile: string;
  readonly stashedLine: string;
  readonly featureSubject: string;
  readonly stashedSubject: string;
  readonly sideSubject: string;
  readonly mergeSubject: string;
  readonly rebasedSubject: string;
  readonly stashListOutput: string;
  readonly readmeAfterStashOutput: string;
  readonly stashListAfterPopOutput: string;
  readonly featureHeadOutput: string;
}

const PROFILE_BRANCH = "profile-application";

function createGitOperationsProbe(token: string): GitOperationsProbe {
  return {
    token,
    featureBranch: `ops-feature-${token}`,
    sideBranch: `ops-side-${token}`,
    rebasedBranch: `ops-rebased-${token}`,
    tag: `ops-tag-${token}`,
    featureFile: `ops-feature-${token}.txt`,
    sideFile: `ops-side-${token}.txt`,
    rebasedFile: `ops-rebased-${token}.txt`,
    stashedLine: `stashed-${token}`,
    featureSubject: `ops: feature ${token}`,
    stashedSubject: `ops: stashed ${token}`,
    sideSubject: `ops: side ${token}`,
    mergeSubject: `ops: merge ${token}`,
    rebasedSubject: `ops: rebased ${token}`,
    stashListOutput: `${WORKTREE}/ops-stash-list-${token}`,
    readmeAfterStashOutput: `${WORKTREE}/ops-readme-after-stash-${token}`,
    stashListAfterPopOutput: `${WORKTREE}/ops-stash-list-after-pop-${token}`,
    featureHeadOutput: `${WORKTREE}/ops-feature-head-${token}`,
  };
}

/** The scripted turn's commands, keyed by the git operation each one performs. */
function gitOperationCommands(probe: GitOperationsProbe) {
  const git = `git -C ${WORKTREE}`;
  const commitFile = (file: string, subject: string) =>
    `printf '%s' '${file}' > ${WORKTREE}/${file} && ${git} add ${file} && ${git} commit -m '${subject}'`;
  return {
    createFeatureBranch: `${git} switch -c ${probe.featureBranch}`,
    commitFeatureFile: commitFile(probe.featureFile, probe.featureSubject),
    modifyTrackedFile: `printf '%s\\n' '${probe.stashedLine}' >> ${WORKTREE}/README.md`,
    stashChanges: `${git} stash`,
    recordStashList: `${git} stash list > ${probe.stashListOutput}`,
    recordReadmeAfterStash: `cat ${WORKTREE}/README.md > ${probe.readmeAfterStashOutput}`,
    popStash: `${git} stash pop`,
    recordStashListAfterPop: `${git} stash list > ${probe.stashListAfterPopOutput}`,
    commitStashedChange: `${git} commit -a -m '${probe.stashedSubject}'`,
    recordFeatureHead: `${git} rev-parse HEAD > ${probe.featureHeadOutput}`,
    tagFeatureHead: `${git} tag ${probe.tag}`,
    resetToPreviousCommit: `${git} reset --hard HEAD~1`,
    createSideBranch: `${git} switch -c ${probe.sideBranch} ${PROFILE_BRANCH}`,
    commitSideFile: commitFile(probe.sideFile, probe.sideSubject),
    switchToFeatureBranch: `${git} switch ${probe.featureBranch}`,
    mergeSideBranch: `${git} merge --no-ff -m '${probe.mergeSubject}' ${probe.sideBranch}`,
    createRebasedBranch: `${git} switch -c ${probe.rebasedBranch} ${PROFILE_BRANCH}`,
    commitRebasedFile: commitFile(probe.rebasedFile, probe.rebasedSubject),
    rebaseOntoFeatureBranch: `${git} rebase ${probe.featureBranch}`,
    switchToProfileBranch: `${git} switch ${PROFILE_BRANCH}`,
  };
}

type GitOperationName = keyof ReturnType<typeof gitOperationCommands>;

function assertEveryOperationSucceeded(calls: ScriptedTurnCalls<GitOperationName>): void {
  for (const [name, call] of Object.entries(calls)) {
    assert.equal(
      call.exitCode,
      0,
      `${name} failed in the sandboxed linked worktree: ${call.output}`,
    );
    assertSuccess(call);
  }
}

/** Branch creation and switching, and a stash that reverts then restores a tracked change. */
async function assertBranchAndStash(
  environment: Environment,
  probe: GitOperationsProbe,
): Promise<void> {
  const container = environment.container;
  await trustedGit(environment, SOURCE_CHECKOUT, [
    "rev-parse",
    "--verify",
    `refs/heads/${probe.featureBranch}`,
  ]);
  const stashList = (await readContainerFile(container, probe.stashListOutput)).toString("utf8");
  assert.match(stashList, /^stash@\{0\}: /, `the stash was not recorded: "${stashList}"`);
  const readmeAfterStash = (
    await readContainerFile(container, probe.readmeAfterStashOutput)
  ).toString("utf8");
  assert.equal(
    readmeAfterStash.includes(probe.stashedLine),
    false,
    "git stash did not revert the tracked change in the worktree.",
  );
  const stashListAfterPop = await readContainerFile(container, probe.stashListAfterPopOutput);
  assert.equal(stashListAfterPop.length, 0, "git stash pop left the stash entry in place.");
}

/** A tag naming the stashed commit, which still carries the restored tracked change. */
async function assertTagNamesStashedCommit(
  environment: Environment,
  probe: GitOperationsProbe,
): Promise<void> {
  const featureHead = (
    await readContainerFile(environment.container, probe.featureHeadOutput)
  ).toString("utf8");
  const tagged = await trustedGit(environment, SOURCE_CHECKOUT, [
    "rev-parse",
    `${probe.tag}^{commit}`,
  ]);
  assert.equal(tagged.trim(), featureHead.trim(), "the tag does not name the stashed commit.");
  const taggedReadme = await trustedGit(environment, SOURCE_CHECKOUT, [
    "show",
    `${probe.tag}:README.md`,
  ]);
  assert.ok(
    taggedReadme.includes(probe.stashedLine),
    "the stashed change was not restored and committed.",
  );
}

/** A reset that drops the stashed commit from the feature branch and a merge commit on top. */
async function assertResetAndMerge(
  environment: Environment,
  probe: GitOperationsProbe,
): Promise<void> {
  const beforeStashedCommit = await trustedGit(environment, SOURCE_CHECKOUT, [
    "rev-parse",
    `${probe.tag}~1`,
  ]);
  const sideHead = await trustedGit(environment, SOURCE_CHECKOUT, ["rev-parse", probe.sideBranch]);
  const mergeLine = await trustedGit(environment, SOURCE_CHECKOUT, [
    "rev-list",
    "--parents",
    "-n",
    "1",
    probe.featureBranch,
  ]);
  const [, firstParent, secondParent, ...otherParents] = mergeLine.trim().split(" ");
  assert.equal(
    firstParent,
    beforeStashedCommit.trim(),
    "the feature branch still contains the commit that git reset dropped.",
  );
  assert.equal(secondParent, sideHead.trim(), "the merge commit does not join the side branch.");
  assert.deepEqual(otherParents, [], "the merge commit has more than two parents.");
  const mergeSubject = await trustedGit(environment, SOURCE_CHECKOUT, [
    "log",
    "-1",
    "--format=%s",
    probe.featureBranch,
  ]);
  assert.equal(mergeSubject.trim(), probe.mergeSubject);
}

/** A rebased branch whose single commit now sits directly on the feature branch's merge commit. */
async function assertRebase(environment: Environment, probe: GitOperationsProbe): Promise<void> {
  const featureHead = await trustedGit(environment, SOURCE_CHECKOUT, [
    "rev-parse",
    probe.featureBranch,
  ]);
  const rebasedParent = await trustedGit(environment, SOURCE_CHECKOUT, [
    "rev-parse",
    `${probe.rebasedBranch}^`,
  ]);
  assert.equal(
    rebasedParent.trim(),
    featureHead.trim(),
    "git rebase did not replay the commit onto the feature branch.",
  );
  const subject = await trustedGit(environment, SOURCE_CHECKOUT, [
    "log",
    "-1",
    "--format=%s",
    probe.rebasedBranch,
  ]);
  assert.equal(subject.trim(), probe.rebasedSubject);
  const inheritedFile = await trustedGit(environment, SOURCE_CHECKOUT, [
    "show",
    `${probe.rebasedBranch}:${probe.featureFile}`,
  ]);
  assert.equal(inheritedFile, probe.featureFile);
}

async function assertWorktreeBackOnProfileBranchWithoutSequencerState(
  environment: Environment,
): Promise<void> {
  const branch = await trustedGit(environment, WORKTREE, ["rev-parse", "--abbrev-ref", "HEAD"]);
  assert.equal(
    branch.trim(),
    PROFILE_BRANCH,
    "the turn did not switch back to the profile branch.",
  );
  for (const pseudoref of ["CHERRY_PICK_HEAD", "REBASE_HEAD", "AUTO_MERGE"]) {
    const gitPath = (
      await trustedGit(environment, WORKTREE, ["rev-parse", "--git-path", pseudoref])
    ).trim();
    const path = gitPath.startsWith("/") ? gitPath : `${WORKTREE}/${gitPath}`;
    assert.equal(
      await containerPathExists(environment.container, path),
      false,
      `the turn left ${pseudoref} in the worktree's git directory.`,
    );
  }
}
