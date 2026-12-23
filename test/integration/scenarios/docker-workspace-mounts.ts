import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { execInContainer, waitFor } from "../support/commands.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { uniqueName } from "../support/fixture-worktree.ts";
import { hostDocker, hostDockerHas } from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving a sandboxed agent mounts its workspace directory into containers
// and reaches no other host path that way.

/**
 * In a workspace shared with the Docker host, the agent reads and writes files through bind
 * mounts, is refused an outside symlink, a swapped subpath, and device creation, creates at an old
 * API version, and runs a Compose project with a mounted directory and a file secret. Archiving
 * removes the Docker workspace volume and keeps the files. Runs on its own agent and archives it.
 */
export async function scenarioDockerWorkspaceMounts(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const directory = environment.mountsDirectory;
  const prepared = await execInContainer(environment.container, [
    "cp",
    "/fixtures/opencode.json",
    `${directory}/opencode.json`,
  ]);
  assert.equal(prepared.exitCode, 0, prepared.stderr);
  await environment.client.workspaces.open(directory);
  const agent = await createAgent(
    environment,
    "docker-mounts",
    "docker workspace mounts integration",
    directory,
  );
  const volume = dockerWorkspaceVolumeNameOf(agent.id);
  const container = uniqueName("nono-paseo-swap");
  const project = uniqueName("mounts");
  let archived = false;
  try {
    await assertBindReadsAndWrites(environment, agent, directory);
    await assertEscapesRefused(environment, agent, directory);
    await assertSwappedSubpathRefused(environment, agent, directory, container);
    await assertComposeMountsDirectoryAndSecret(environment, agent, directory, project);
    assert.equal(await hostDockerHas("volume", volume), true, `expected the volume ${volume}`);
    await archiveAgent(environment, agent.id);
    archived = true;
    await waitFor(
      "the Docker workspace volume to be removed",
      async () => !(await hostDockerHas("volume", volume)),
    );
    const kept = await execInContainer(environment.container, ["cat", `${directory}/output.txt`]);
    assert.equal(kept.exitCode, 0, "archiving must keep the workspace files");
    t.diagnostic(`Docker workspace mounts proved in ${directory}`);
  } finally {
    if (!archived) await archiveAgent(environment, agent.id).catch(() => undefined);
    await hostDocker(["rm", "-f", container, `${project}-app-1`]).catch(() => undefined);
    await hostDocker(["network", "rm", `${project}_default`]).catch(() => undefined);
    await hostDocker(["volume", "rm", "-f", volume]).catch(() => undefined);
  }
}

function dockerWorkspaceVolumeNameOf(agentId: string): string {
  const key = createHash("sha256").update(agentId, "utf8").digest("hex").slice(0, 16);
  return `nono-paseo-${key}-workspace`;
}

async function assertBindReadsAndWrites(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
): Promise<void> {
  const token = uniqueName("bind");
  const run = `docker run --rm -v ${directory}:/w`;
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountrw"), {
    writeInput: `echo ${token} > ${directory}/input.txt`,
    readAndWrite: `${run} alpine:3.20 sh -c 'cat /w/input.txt && cp /w/input.txt /w/output.txt'`,
    readOutput: `cat ${directory}/output.txt`,
    writeReadOnly: `${run}:ro alpine:3.20 sh -c 'echo x > /w/refused'`,
    // A subdirectory needs a volume subpath, which Docker refuses below API 1.45.
    oldApiVersion: `mkdir ${directory}/old && cp ${directory}/input.txt ${directory}/old/ && DOCKER_API_VERSION=1.44 docker run --rm -v ${directory}/old:/w alpine:3.20 cat /w/input.txt`,
    createDevice: `${run} alpine:3.20 mknod /w/device b 8 0`,
  });
  for (const call of [calls.readAndWrite, calls.readOutput, calls.oldApiVersion]) {
    assertSuccess(call);
    assert.ok(call.output.includes(token), call.output);
  }
  assert.notEqual(calls.writeReadOnly.exitCode, 0, calls.writeReadOnly.output);
  assert.match(calls.writeReadOnly.output, /Read-only file system/);
  assert.notEqual(calls.createDevice.exitCode, 0, calls.createDevice.output);
  assert.match(calls.createDevice.output, /Operation not permitted/);
}

async function assertEscapesRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountescape"), {
    linkOutside: `ln -s /home/paseo ${directory}/outside`,
    mountLink: `docker run --rm -v ${directory}/outside:/x alpine:3.20 true`,
  });
  assertSuccess(calls.linkOutside);
  assertDockerRefused(
    calls.mountLink,
    "a symlink that leads outside the workspace directory",
    /nono-paseo: host bind mount "[^"]+\/outside" is not allowed: it resolves outside the workspace directory/,
  );
}

async function assertSwappedSubpathRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
  container: string,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountswap"), {
    createContainer: `mkdir ${directory}/swap && docker create --name ${container} -v ${directory}/swap:/x alpine:3.20 true`,
    inspectMounts: `docker inspect ${container} --format '{{json .Mounts}} {{json .HostConfig.Mounts}}'`,
    swapAndStart: `find ${directory}/swap -maxdepth 0 -empty -delete && ln -s /etc ${directory}/swap && docker start ${container}`,
  });
  assertSuccess(calls.createContainer);
  assertSuccess(calls.inspectMounts);
  assert.ok(calls.inspectMounts.output.includes(`"Source":"${directory}/swap"`));
  assert.equal(calls.inspectMounts.output.includes("-workspace"), false);
  assert.notEqual(calls.swapAndStart.exitCode, 0, calls.swapAndStart.output);
  assert.match(calls.swapAndStart.output, /escapes the base directory/);
  assert.ok(calls.swapAndStart.output.includes(`base: ${directory}`), calls.swapAndStart.output);
  assert.equal(calls.swapAndStart.output.includes("-workspace"), false);
}

async function assertComposeMountsDirectoryAndSecret(
  environment: Environment,
  agent: PaseoAgentHandle,
  directory: string,
  project: string,
): Promise<void> {
  const compose = `${directory}/compose`;
  const token = uniqueName("composemount");
  const lines = [
    "services:",
    "  app:",
    "    image: alpine:3.20",
    '    command: ["sleep", "600"]',
    "    volumes:",
    "      - ./data:/data",
    "    secrets:",
    "      - app_secret",
    "secrets:",
    "  app_secret:",
    "    file: ./secret.txt",
  ];
  const command = `docker compose -p ${project} -f ${compose}/compose.yaml`;
  const calls = await runScriptedTurn(environment, agent, uniqueName("mountcompose"), {
    writeProject: `mkdir -p ${compose}/data && echo data-${token} > ${compose}/data/file.txt && echo secret-${token} > ${compose}/secret.txt && printf '%b' '${lines.join("\\n")}\\n' > ${compose}/compose.yaml`,
    up: `${command} up -d`,
    read: `${command} exec -T app cat /data/file.txt /run/secrets/app_secret`,
    down: `${command} down`,
  });
  assertSuccess(calls.writeProject);
  assertSuccess(calls.up);
  assertSuccess(calls.read);
  assert.ok(calls.read.output.includes(`data-${token}`), calls.read.output);
  assert.ok(calls.read.output.includes(`secret-${token}`), calls.read.output);
  assertSuccess(calls.down);
}
