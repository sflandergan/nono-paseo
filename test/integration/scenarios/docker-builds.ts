import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor } from "../support/commands.ts";
import { DOCKER_BUILDER_IDLE_MS } from "../support/container.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import {
  hostDocker,
  hostDockerContainerRunning,
  hostDockerHas,
  hostDockerOutput,
} from "../support/host-docker.ts";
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

const IDLE_STOP_TIMEOUT_MS = DOCKER_BUILDER_IDLE_MS + 60_000;
const FULL_CAPABILITIES = /Cap(?:Eff|Bnd):\s*(?:000001ffffffffff|0000003fffffffff)/i;

/**
 * On fresh agents, `docker ps -a` and `docker buildx ls` each show the agent's Docker builder
 * before any build runs; then an agent of a supported provider builds images with BuildKit
 * through its own Docker builder: `docker buildx build --load`, plain `docker build`, and
 * `docker compose build` of a Dockerfile
 * that uses `# syntax=` succeed and leave the image in the daemon; a build that asks for
 * `security.insecure` does not run privileged; an exec as root into the Docker builder is
 * refused; a build sent to the daemon's own BuildKit is refused; a Docker builder that cannot be
 * provisioned fails the build after buildx retries the failed inspect, while a direct inspect
 * reports the plugin's message; the Docker builder stops when idle and starts again for the next
 * build; archiving the agent removes it. Runs on its own agents and archives them.
 */
export async function scenarioDockerBuilds(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-builds", "docker builds integration");
  const names = buildNames(agent.id);
  let archived = false;
  try {
    await assertBuilderVisibleBeforeAnyBuild(environment);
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
    if (!archived) {
      // Before archiving (which removes the builder), record why it could not be built through:
      // its state and logs, and whether the pinned builder image was ever pulled.
      t.diagnostic(await dockerBuilderDiagnosis(names.builder));
      await archiveAgent(environment, agent.id).catch(() => undefined);
    }
    await hostDocker(["rmi", "-f", names.buildx, names.plain, names.compose, names.insecure]).catch(
      () => undefined,
    );
  }
}

/** The builder container's host-side state, image, and logs at the moment the scenario failed. */
async function dockerBuilderDiagnosis(builder: string): Promise<string> {
  const state = await hostDockerOutput([
    "inspect",
    "--format",
    "status={{.State.Status}} exit={{.State.ExitCode}} error={{.State.Error}} image={{.Config.Image}} securityOpt={{json .HostConfig.SecurityOpt}}",
    builder,
  ]);
  const images = await hostDockerOutput([
    "images",
    "moby/buildkit",
    "--format",
    "{{.ID}} {{.Digest}} {{.Size}}",
  ]);
  const logs = await hostDockerOutput(["logs", "--tail", "50", builder]);
  return `docker builder ${builder}:\n${state}\nbuildkit images:\n${images}\nlogs:\n${logs}`;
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

/**
 * On two fresh agents that have run nothing yet, a container listing and a builder listing
 * each surface the agent's Docker builder before any build: `docker ps -a` provisions it
 * through the container-list trigger, and `docker buildx ls` reaches it by inspecting it by
 * name, the same traversal `docker buildx build` makes. Each agent is archived afterwards,
 * which removes its Docker builder.
 */
async function assertBuilderVisibleBeforeAnyBuild(environment: Environment): Promise<void> {
  const listAgent = await createAgent(
    environment,
    "docker-builds-list-first",
    "docker builder list first",
  );
  const listNames = buildNames(listAgent.id);
  try {
    const calls = await runScriptedTurn(environment, listAgent, uniqueName("listfirst"), {
      listContainers: "docker ps -a",
    });
    assertSuccess(calls.listContainers);
    assert.ok(
      calls.listContainers.output.includes(listNames.builder),
      `expected the Docker builder in the container listing: ${calls.listContainers.output}`,
    );
    assert.equal(
      await hostDockerHas("container", listNames.builder),
      true,
      "the host daemon has the Docker builder listed by the fresh agent",
    );
  } finally {
    await archiveAgent(environment, listAgent.id).catch(() => undefined);
  }

  const buildxAgent = await createAgent(
    environment,
    "docker-builds-buildx-first",
    "docker builder buildx first",
  );
  const buildxNames = buildNames(buildxAgent.id);
  try {
    const calls = await runScriptedTurn(environment, buildxAgent, uniqueName("buildxfirst"), {
      listBuilders: "docker buildx ls",
    });
    assertSuccess(calls.listBuilders);
    assert.ok(
      calls.listBuilders.output.includes(buildxNames.builder),
      `expected the Docker builder in the builder list: ${calls.listBuilders.output}`,
    );
    assert.equal(
      await hostDockerHas("container", buildxNames.builder),
      true,
      "the host daemon has the Docker builder reached by docker buildx ls on the fresh agent",
    );
  } finally {
    await archiveAgent(environment, buildxAgent.id).catch(() => undefined);
  }
}

async function assertBuildsSucceed(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BuildNames,
): Promise<void> {
  const first = await runScriptedTurn(environment, agent, uniqueName("buildx"), {
    writeBuildxDockerfile: `mkdir -p ${names.directory} && printf '%b' '# syntax=docker/dockerfile:1\\nFROM alpine:3.20\\nRUN echo built-${names.token} > /built\\n' > ${names.directory}/Dockerfile`,
    buildWithBuildx: `docker buildx build --load -t ${names.buildx} ${names.directory}`,
    execAsRootInBuilder: `docker exec -u 0 ${names.builder} id`,
    inspectBuiltImage: `docker image inspect ${names.buildx}`,
  });
  assertSuccess(first.writeBuildxDockerfile);
  assertSuccess(first.buildWithBuildx);
  assertDockerRefused(
    first.execAsRootInBuilder,
    "an exec as root in the Docker builder",
    /nono-paseo: User must be empty when exec'ing into the Docker builder, which runs only as its default user; omit docker exec's --user\/-u flag/,
  );
  assertSuccess(first.inspectBuiltImage);
  const second = await runScriptedTurn(environment, agent, uniqueName("plainbuild"), {
    buildPlain: `docker build -t ${names.plain} ${names.directory}`,
    writeComposeFile: `printf '%b' 'services:\\n  app:\\n    build: ${names.directory}\\n    image: ${names.compose}\\n' > ${names.composeFile}`,
    buildWithCompose: `docker compose -f ${names.composeFile} build`,
  });
  assertSuccess(second.buildPlain);
  assertSuccess(second.writeComposeFile);
  assertSuccess(second.buildWithCompose);
  for (const image of [names.buildx, names.plain, names.compose]) {
    assert.equal(await hostDockerHas("image", image), true, `the host daemon has ${image}`);
  }
}

async function assertInsecureBuildIsNotPrivileged(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BuildNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("insecure"), {
    writeInsecureDockerfile: `mkdir -p ${names.insecureDirectory} && printf '%b' '# syntax=docker/dockerfile:1-labs\\nFROM alpine:3.20\\nRUN --security=insecure grep -E "^Cap(Eff|Bnd):" /proc/self/status\\n' > ${names.insecureDirectory}/Dockerfile`,
    buildInsecure: `docker buildx build --allow security.insecure --progress=plain --load -t ${names.insecure} ${names.insecureDirectory}`,
  });
  assertSuccess(calls.writeInsecureDockerfile);
  const output = calls.buildInsecure.output;
  // The Docker builder either refuses the entitlement or runs the step without full capabilities.
  assert.doesNotMatch(output, FULL_CAPABILITIES, `the insecure build ran privileged: ${output}`);
}

async function assertDaemonBuildKitRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BuildNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("defaultbuilder"), {
    buildWithDefaultBuilder: `docker buildx build --builder default --load -t ${names.buildx}-refused ${names.directory}`,
  });
  // buildx either reaches the daemon's BuildKit over the refused /grpc tunnel, producing the
  // builder hint, or synthesizes a docker-container "default" builder and is refused when it asks
  // to create that builder's privileged container.
  assertDockerRefused(
    calls.buildWithDefaultBuilder,
    "a build sent to the daemon's own BuildKit",
    /nono-paseo: [^\n]*(?:build with the "nono-paseo" builder|Privileged must be empty for sandboxed agents)/,
  );
}

/**
 * When provisioning fails, a direct inspect of the Docker builder reports the plugin's message;
 * buildx retries that failed inspect for about 20 seconds and then exits with a context deadline
 * exceeded without showing the message. The second agent's own container holds its Docker
 * builder's name, so creating the Docker builder fails with a name conflict.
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
    const calls = await runScriptedTurn(environment, agent, uniqueName("nametaken"), {
      createBuilderNameHolder: `docker create --name ${names.builder} alpine:3.20 true`,
      inspectBuilder: `docker inspect ${names.builder}`,
      buildWithTakenBuilderName: `start=$(date +%s); docker buildx build --load -t ${names.buildx} ${directory}; status=$?; echo "elapsed=$(( $(date +%s) - start ))"; exit $status`,
    });
    assertSuccess(calls.createBuilderNameHolder);
    const inspect = calls.inspectBuilder;
    assert.notEqual(inspect.exitCode, 0, inspect.output);
    assert.match(
      inspect.output,
      /nono-paseo: could not prepare the agent's Docker builder:/,
      `expected the plugin's provisioning failure on inspect: ${inspect.output}`,
    );
    const build = calls.buildWithTakenBuilderName;
    assert.notEqual(build.exitCode, 0, build.output);
    // buildx does not surface the plugin's inspect message; it retries the failed inspect for
    // about 20 seconds and exits with a context deadline exceeded.
    const elapsed = Number(/elapsed=(\d+)/.exec(build.output)?.[1]);
    assert.ok(
      elapsed >= 15,
      `buildx did not retry the failed inspect for about 20 s: ${build.output}`,
    );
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
  const calls = await runScriptedTurn(environment, agent, uniqueName("restart"), {
    buildAfterIdleStop: `docker buildx build --load -t ${names.buildx} ${names.directory}`,
  });
  assertSuccess(calls.buildAfterIdleStop);
  assert.equal(await hostDockerHas("container", names.builder), true);
}
