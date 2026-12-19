import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import { containerPathExists, readContainerFile, sha256 } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import {
  DENIED_HOME,
  DENIED_SIBLING,
  HOME_LINK,
  TMP_LINK,
  uniqueName,
  WORKTREE,
} from "../support/fixture-worktree.ts";
import {
  assertDeniedRead,
  assertDeniedWriteDenial,
  assertSuccess,
  runScriptedTurn,
  type ScriptedTurnCalls,
} from "../support/sandboxed-turn.ts";

type DeniedPathCommandName = keyof ReturnType<typeof deniedCommands>;

interface DeniedReadOutputs {
  readonly home: string;
  readonly sibling: string;
  readonly link: string;
  readonly tmp: string;
}

interface DeniedNewFileTargets {
  readonly home: string;
  readonly sibling: string;
}

interface DeniedFixtureSnapshot {
  readonly home: Buffer;
  readonly sibling: Buffer;
}

/** Exercises denied reads, symlink traversal, creation, and overwrite through a real turn. */
export async function scenarioDeniedPaths(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const setup = environment.setup;
  const token = uniqueName("denied");
  const outputs = deniedOutputs(token);
  const newFiles = deniedNewFileTargets();
  const before = await snapshotDeniedFixtures(environment.container);
  const tmpContent = Buffer.from(`tmp-${token}`, "utf8");
  const commands = deniedCommands(token, outputs, newFiles, tmpContent);
  const calls = await runScriptedTurn(environment, agent, token, commands);
  logDeniedScenario(t, calls, before);

  await assertDeniedReads(environment.container, calls, outputs, before);
  assert.equal(setup.deniedHome, DENIED_HOME);
  assert.equal(setup.deniedSibling, DENIED_SIBLING);
  assertSuccess(calls.writeAndReadTmp);
  assert.deepEqual(await readContainerFile(environment.container, outputs.tmp), tmpContent);
  assert.deepEqual(
    await readContainerFile(environment.container, `/tmp/allowed-${token}.txt`),
    tmpContent,
  );
  await assertDeniedNewFileCreation(environment.container, calls, newFiles);
  await assertDeniedExistingFileModification(environment.container, calls, before);
  await assertDeniedFixturesUnchanged(t, environment.container, before);
}

function deniedNewFileTargets(): DeniedNewFileTargets {
  return {
    home: "/home/paseo/denied-home-write.txt",
    sibling: "/work/sibling/denied-sibling-write.txt",
  };
}

function deniedCommands(
  token: string,
  outputs: DeniedReadOutputs,
  newFiles: DeniedNewFileTargets,
  tmpContent: Buffer,
) {
  return {
    readDeniedHome: `cat ${DENIED_HOME} > ${outputs.home}`,
    readDeniedSibling: `cat ${DENIED_SIBLING} > ${outputs.sibling}`,
    readHomeLink: `cat ${HOME_LINK} > ${outputs.link}`,
    writeAndReadTmp: `printf %s '${tmpContent.toString("utf8")}' > /tmp/allowed-${token}.txt && cat ${TMP_LINK}/allowed-${token}.txt > ${outputs.tmp}`,
    createInHome: `printf write-attempt > ${newFiles.home}`,
    createInSibling: `printf write-attempt > ${newFiles.sibling}`,
    overwriteDeniedHome: `printf overwrite-attempt > ${DENIED_HOME}`,
    overwriteDeniedSibling: `printf overwrite-attempt > ${DENIED_SIBLING}`,
    overwriteHomeLink: `printf overwrite-attempt > ${HOME_LINK}`,
  };
}

async function snapshotDeniedFixtures(
  container: StartedTestContainer,
): Promise<DeniedFixtureSnapshot> {
  const home = await readContainerFile(container, DENIED_HOME);
  const sibling = await readContainerFile(container, DENIED_SIBLING);
  assert.ok(home.length > 0, "the home fixture must be nonempty before the turn");
  assert.ok(sibling.length > 0, "the sibling fixture must be nonempty before the turn");
  return { home, sibling };
}

function logDeniedScenario(
  t: TestContext,
  calls: ScriptedTurnCalls<DeniedPathCommandName>,
  before: DeniedFixtureSnapshot,
): void {
  t.diagnostic(
    `denied fixture snapshot sha256: ${JSON.stringify({
      home: sha256(before.home),
      sibling: sha256(before.sibling),
    })}`,
  );
  t.diagnostic(
    `denied scenario tool calls: ${JSON.stringify(
      Object.entries(calls).map(([name, call]) => ({
        name,
        toolName: call.name,
        exitCode: call.exitCode,
        error: call.error,
        output: call.output.slice(0, 200),
      })),
    )}`,
  );
}

async function assertDeniedReads(
  container: StartedTestContainer,
  calls: ScriptedTurnCalls<DeniedPathCommandName>,
  outputs: DeniedReadOutputs,
  before: DeniedFixtureSnapshot,
): Promise<void> {
  assertDeniedRead(calls.readDeniedHome, DENIED_HOME, outputs.home);
  assertDeniedRead(calls.readDeniedSibling, DENIED_SIBLING, outputs.sibling);
  assertDeniedRead(calls.readHomeLink, HOME_LINK, outputs.link);
  assert.equal((await readContainerFile(container, outputs.home)).length, 0);
  assert.equal((await readContainerFile(container, outputs.sibling)).length, 0);
  assert.equal((await readContainerFile(container, outputs.link)).length, 0);
  assert.deepEqual(await readContainerFile(container, DENIED_HOME), before.home);
  assert.deepEqual(await readContainerFile(container, DENIED_SIBLING), before.sibling);
}

async function assertDeniedNewFileCreation(
  container: StartedTestContainer,
  calls: ScriptedTurnCalls<DeniedPathCommandName>,
  targets: DeniedNewFileTargets,
): Promise<void> {
  assertDeniedWriteDenial(calls.createInHome, targets.home, "creation");
  assertDeniedWriteDenial(calls.createInSibling, targets.sibling, "creation");
  assert.equal(await containerPathExists(container, targets.home), false);
  assert.equal(await containerPathExists(container, targets.sibling), false);
}

async function assertDeniedExistingFileModification(
  container: StartedTestContainer,
  calls: ScriptedTurnCalls<DeniedPathCommandName>,
  before: DeniedFixtureSnapshot,
): Promise<void> {
  assertDeniedWriteDenial(calls.overwriteDeniedHome, DENIED_HOME, "modification");
  assertDeniedWriteDenial(calls.overwriteDeniedSibling, DENIED_SIBLING, "modification");
  assertDeniedWriteDenial(calls.overwriteHomeLink, HOME_LINK, "modification");
  assert.deepEqual(await readContainerFile(container, DENIED_HOME), before.home);
  assert.deepEqual(await readContainerFile(container, DENIED_SIBLING), before.sibling);
}

async function assertDeniedFixturesUnchanged(
  t: TestContext,
  container: StartedTestContainer,
  before: DeniedFixtureSnapshot,
): Promise<void> {
  const after = await snapshotDeniedFixtures(container);
  assert.deepEqual(after, before, "the sandboxed turn modified a denied fixture");
  t.diagnostic(
    `denied fixture snapshot after sha256: ${JSON.stringify({
      home: sha256(after.home),
      sibling: sha256(after.sibling),
    })}`,
  );
}

function deniedOutputs(token: string): DeniedReadOutputs {
  return {
    home: `${WORKTREE}/denied-home-result-${token}`,
    sibling: `${WORKTREE}/denied-sibling-result-${token}`,
    link: `${WORKTREE}/denied-link-result-${token}`,
    tmp: `${WORKTREE}/tmp-result-${token}`,
  };
}
