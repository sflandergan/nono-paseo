import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor } from "../support/commands.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import { hostDocker, hostDockerContainerRunning, hostDockerHas } from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving BuildKit builds succeed through the agent's Docker builder while
// the daemon's own BuildKit, insecure builds, and unprovisionable builders stay bounded.

/** Names and paths of one scenario run. */
interface BuildNames {
  readonly buildx: string;
  readonly plain: string;
  readonly compose: string;
  readonly insecure: string;
  readonly directory: string;
  readonly insecureDirectory: string;
  readonly composeFile: string;
  /** The agent's Docker builder container, named from the agent's path key. */
  readonly builder: string;
  readonly token: string;
}

const IDLE_STOP_TIMEOUT_MS = 90_000;
const FULL_CAPABILITIES = /Cap(?:Eff|Bnd):\s*(?:000001ffffffffff|0000003fffffffff)/i;

/**
 * An agent of a supported provider builds images with BuildKit through its own Docker builder:
 * `docker buildx build --load`, plain `docker build`, and `docker compose build` of a Dockerfile
 * that uses `# syntax=` succeed and leave the image in the daemon; a build that asks for
 * `security.insecure` does not run privileged; a build sent to the daemon's own BuildKit is
 * refused; a Docker builder that cannot be provisioned fails the build promptly with the plugin's
 * message; the Docker builder stops when idle and starts again for the next build; archiving the
 * agent removes it. Runs on its own agents and archives them.
 */
export async function scenarioDockerBuilds(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-builds", "docker builds integration");
  const names = buildNames(agent.id);
  let archived = false;
  try {
    await assertBuildsSucceed(environment, agent, names);
    await assertInsecureBuildIsNotPrivileged(environment, agent, names);
    await assertDaemonBuildKitRefused(environment, agent, names);
    await assertFailedProvisioningIsReported(environment, names.directory);
    await assertBuilderStopsWhenIdleAndStartsAgain(t, environment, agent, names);
    await archiveAgent(environment, agent.id);
    archived = true;
    await waitFor(
      "the archived agent's Docker builder to be removed",
      async () => !(await hostDockerHas("container", names.builder)),
    );
  } finally {
    if (!archived) await archiveAgent(environment, agent.id).catch(() => undefined);
    await hostDocker(["rmi", "-f", names.buildx, names.plain, names.compose, names.insecure]).catch(
      () => undefined,
    );
  }
}

function buildNames(agentId: string): BuildNames {
  const token = uniqueName("build");
  const key = createHash("sha256").update(agentId, "utf8").digest("hex").slice(0, 16);
  return {
    buildx: `nono-paseo-${token}:buildx`,
    plain: `nono-paseo-${token}:plain`,
    compose: `nono-paseo-${token}:compose`,
    insecure: `nono-paseo-${token}:insecure`,
    directory: `${WORKTREE}/builds/app`,
    insecureDirectory: `${WORKTREE}/builds/insecure`,
    composeFile: `${WORKTREE}/builds/compose.yaml`,
    builder: `nono-paseo-${key}-builder`,
    token,
  };
}

async function assertBuildsSucceed(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BuildNames,
): Promise<void> {
  const first = await runScriptedTurn(environment, agent, uniqueName("buildx"), [
    `mkdir -p ${names.directory} && printf '%b' '# syntax=docker/dockerfile:1\\nFROM alpine:3.20\\nRUN echo built-${names.token} > /built\\n' > ${names.directory}/Dockerfile`,
    `docker buildx build --load -t ${names.buildx} ${names.directory}`,
    `docker image inspect ${names.buildx}`,
  ]);
  for (const index of [0, 1, 2]) assertSuccess(first.get(index));
  const second = await runScriptedTurn(environment, agent, uniqueName("plainbuild"), [
    `docker build -t ${names.plain} ${names.directory}`,
    `printf '%b' 'services:\\n  app:\\n    build: ${names.directory}\\n    image: ${names.compose}\\n' > ${names.composeFile}`,
    `docker compose -f ${names.composeFile} build`,
  ]);
  for (const index of [0, 1, 2]) assertSuccess(second.get(index));
  for (const image of [names.buildx, names.plain, names.compose]) {
    assert.equal(await hostDockerHas("image", image), true, `the host daemon has ${image}`);
  }
}

async function assertInsecureBuildIsNotPrivileged(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BuildNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("insecure"), [
    `mkdir -p ${names.insecureDirectory} && printf '%b' '# syntax=docker/dockerfile:1-labs\\nFROM alpine:3.20\\nRUN --security=insecure grep -E "^Cap(Eff|Bnd):" /proc/self/status\\n' > ${names.insecureDirectory}/Dockerfile`,
    `docker buildx build --allow security.insecure --progress=plain --load -t ${names.insecure} ${names.insecureDirectory}`,
  ]);
  assertSuccess(calls.get(0));
  const output = calls.get(1)?.output ?? "";
  // The Docker builder either refuses the entitlement or runs the step without full capabilities.
  assert.doesNotMatch(output, FULL_CAPABILITIES, `the insecure build ran privileged: ${output}`);
}

async function assertDaemonBuildKitRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BuildNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("defaultbuilder"), [
    `docker buildx build --builder default --load -t ${names.buildx}-refused ${names.directory}`,
  ]);
  assertDockerRefused(calls.get(0), "a build sent to the daemon's own BuildKit");
}

/**
 * When provisioning fails, buildx shows the plugin's message instead of retrying for about 20
 * seconds. The second agent's own container holds its Docker builder's name, so creating the
 * Docker builder fails with a name conflict.
 */
async function assertFailedProvisioningIsReported(
  environment: Environment,
  directory: string,
): Promise<void> {
  const agent = await createAgent(
    environment,
    "docker-builds-name-taken",
    "docker builds name taken",
  );
  const names = buildNames(agent.id);
  try {
    const calls = await runScriptedTurn(environment, agent, uniqueName("nametaken"), [
      `docker create --name ${names.builder} alpine:3.20 true`,
      `start=$(date +%s); docker buildx build --load -t ${names.buildx} ${directory}; status=$?; echo "elapsed=$(( $(date +%s) - start ))"; exit $status`,
    ]);
    assertSuccess(calls.get(0));
    const build = calls.get(1);
    assert.ok(build, "missing tool call for the build whose Docker builder cannot be provisioned");
    assert.notEqual(build.exitCode, 0, build.output);
    assert.match(build.output, /nono-paseo: could not prepare the agent's Docker builder:/);
    const elapsed = Number(/elapsed=(\d+)/.exec(build.output)?.[1]);
    assert.ok(elapsed < 15, `buildx kept retrying for ${elapsed} s: ${build.output}`);
  } finally {
    await archiveAgent(environment, agent.id).catch(() => undefined);
  }
}

async function assertBuilderStopsWhenIdleAndStartsAgain(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BuildNames,
): Promise<void> {
  await waitFor(
    "the idle Docker builder to stop",
    async () => !(await hostDockerContainerRunning(names.builder)),
    IDLE_STOP_TIMEOUT_MS,
  );
  t.diagnostic(`the Docker builder ${names.builder} stopped after its idle time`);
  const calls = await runScriptedTurn(environment, agent, uniqueName("restart"), [
    `docker buildx build --load -t ${names.buildx} ${names.directory}`,
  ]);
  assertSuccess(calls.get(0));
  assert.equal(await hostDockerHas("container", names.builder), true);
}
