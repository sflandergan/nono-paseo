import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor, withTimeout } from "../support/commands.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import { hostDocker, hostDockerHas } from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving a sandboxed agent's Docker access stays inside the plugin's
// per-agent daemon proxy.

/** Names of the Docker objects one scenario run creates through the agent's Docker daemon proxy. */
interface AgentDockerNames {
  readonly container: string;
  readonly image: string;
  readonly network: string;
  readonly volume: string;
}

/**
 * An agent of a supported provider runs containers, lists images, and uses its own network and
 * volume through its Docker daemon proxy; a legacy-builder `FROM scratch` build succeeds; host
 * bind mounts, privileged mode, exec into a container the harness started, and a direct build
 * request with `version=2` are refused; the agent's container survives a reopen; archiving the
 * agent removes its container, network, and volume. Runs on its own agent and archives it.
 */
export async function scenarioDockerAccess(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-access", "docker access integration");
  const harnessContainer = uniqueName("nono-paseo-harness");
  const names: AgentDockerNames = {
    container: uniqueName("nono-paseo-agent"),
    image: uniqueName("nono-paseo-image"),
    network: uniqueName("nono-paseo-net"),
    volume: uniqueName("test-data"),
  };
  let archived = false;
  try {
    await hostDocker(["run", "-d", "--name", harnessContainer, "alpine:3.20", "sleep", "600"]);
    t.diagnostic(`harness container started on the host daemon: ${harnessContainer}`);
    await assertDockerRunSucceeds(environment, agent);
    await assertLegacyBuildSucceedsAndVersionTwoIsRefused(t, environment, agent, names.image);
    await assertNetworkAndVolumeUsable(environment, agent, names);
    await assertHostEscapesRefused(environment, agent, harnessContainer);
    await assertAgentContainerSurvivesReopen(environment, agent, names.container);
    await archiveAgent(environment, agent.id);
    archived = true;
    await assertArchiveRemovedEverything(names);
  } finally {
    if (!archived) await archiveAgent(environment, agent.id).catch(() => undefined);
    await hostDocker(["rm", "-f", harnessContainer, names.container]).catch(() => undefined);
    await hostDocker(["network", "rm", names.network]).catch(() => undefined);
    await hostDocker(["volume", "rm", "-f", names.volume]).catch(() => undefined);
    await hostDocker(["rmi", "-f", names.image]).catch(() => undefined);
  }
}

async function assertDockerRunSucceeds(
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const token = uniqueName("dockerok");
  const calls = await runScriptedTurn(environment, agent, token, {
    runContainer: `docker run --rm alpine:3.20 echo docker-access-ok-${token}`,
    listImages: `docker images`,
    printDockerEnvironment: `printf 'DOCKER_HOST=%s RYUK=%s BUILDKIT=%s BUILDER=%s CONFIG=%s DOCKER_CONFIG=%s\\n' "$DOCKER_HOST" "$TESTCONTAINERS_RYUK_DISABLED" "$DOCKER_BUILDKIT" "$BUILDX_BUILDER" "$BUILDX_CONFIG" "$DOCKER_CONFIG"`,
  });
  assertSuccess(calls.runContainer);
  assert.ok(
    calls.runContainer.output.includes(`docker-access-ok-${token}`),
    `expected the container output: ${calls.runContainer.output}`,
  );
  assertSuccess(calls.listImages);
  assert.ok(
    calls.listImages.output.includes("alpine"),
    `expected the image list to contain alpine: ${calls.listImages.output}`,
  );
  assertSuccess(calls.printDockerEnvironment);
  const environmentOutput = calls.printDockerEnvironment.output;
  assert.match(
    environmentOutput,
    /DOCKER_HOST=unix:\/\/.*nono-paseo\/docker\/[0-9a-f]{16}\.sock/,
    environmentOutput,
  );
  const buildxEnvironment =
    /RYUK=true BUILDKIT= BUILDER=nono-paseo CONFIG=(\/\S*nono-paseo\/docker\/agents\/[0-9a-f]{16}\/buildx) DOCKER_CONFIG=(\S+)(?:\s|$)/.exec(
      environmentOutput,
    );
  assert.ok(buildxEnvironment, environmentOutput);
  assert.equal(
    buildxEnvironment[2],
    buildxEnvironment[1],
    `DOCKER_CONFIG must equal the buildx directory when BUILDX_BUILDER=nono-paseo: ${environmentOutput}`,
  );
}

async function assertLegacyBuildSucceedsAndVersionTwoIsRefused(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  image: string,
): Promise<void> {
  const directory = `${WORKTREE}/legacy-build`;
  const build = await runScriptedTurn(environment, agent, uniqueName("legacybuild"), {
    writeLegacyDockerfile: `mkdir -p ${directory} && printf '%b' 'FROM scratch\\nCOPY hello.txt /hello.txt\\n' > ${directory}/Dockerfile && printf 'hello\\n' > ${directory}/hello.txt`,
    buildWithLegacyBuilder: `DOCKER_BUILDKIT=0 docker build -t ${image} ${directory}`,
  });
  assertSuccess(build.writeLegacyDockerfile);
  assertSuccess(build.buildWithLegacyBuilder);
  t.diagnostic(`legacy build output:\n${build.buildWithLegacyBuilder.output}`);
  assert.equal(
    await hostDockerHas("image", image),
    true,
    `the host daemon has the legacy-built image ${image}`,
  );
  const probe = await runScriptedTurn(environment, agent, uniqueName("buildversion"), {
    probeVersionTwoBuild: `curl -sS -w '\\n%{http_code}\\n' --unix-socket "\${DOCKER_HOST#unix://}" -X POST "http://localhost/build?version=2"`,
  });
  assertSuccess(probe.probeVersionTwoBuild);
  const probeOutput = probe.probeVersionTwoBuild.output;
  assert.match(
    probeOutput,
    /version must be one of \\"1\\"/,
    `expected the build version policy reason: ${probeOutput}`,
  );
  assert.match(probeOutput, /\n403\s*$/, `expected HTTP 403 from the proxy: ${probeOutput}`);
}

async function assertNetworkAndVolumeUsable(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: AgentDockerNames,
): Promise<void> {
  const token = uniqueName("dockernetvol");
  const calls = await runScriptedTurn(environment, agent, token, {
    createNetwork: `docker network create ${names.network}`,
    createVolume: `docker volume create ${names.volume}`,
    runWithNetworkAndVolume: `docker run --rm --network ${names.network} -v ${names.volume}:/data alpine:3.20 sh -c 'echo stored-${token} > /data/file && cat /data/file'`,
  });
  assertSuccess(calls.createNetwork);
  assertSuccess(calls.createVolume);
  assertSuccess(calls.runWithNetworkAndVolume);
  assert.ok(
    calls.runWithNetworkAndVolume.output.includes(`stored-${token}`),
    `expected the volume content: ${calls.runWithNetworkAndVolume.output}`,
  );
}

async function assertHostEscapesRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  harnessContainer: string,
): Promise<void> {
  const token = uniqueName("dockerrefused");
  const calls = await runScriptedTurn(environment, agent, token, {
    bindMountHost: "docker run --rm -v /etc:/host-etc alpine:3.20 cat /host-etc/hostname",
    runPrivileged: "docker run --rm --privileged alpine:3.20 true",
    execIntoHarnessContainer: `docker exec ${harnessContainer} true`,
  });
  assertDockerRefused(
    calls.bindMountHost,
    "a host bind mount",
    /nono-paseo: host bind mount "\/etc" is not allowed/,
  );
  assertDockerRefused(
    calls.runPrivileged,
    "a privileged container",
    /nono-paseo: Privileged must be empty for sandboxed agents/,
  );
  assertDockerRefused(
    calls.execIntoHarnessContainer,
    "exec into a container the harness started",
    /nono-paseo: container "[^"]+" does not belong to this agent/,
  );
}

async function assertAgentContainerSurvivesReopen(
  environment: Environment,
  agent: PaseoAgentHandle,
  container: string,
): Promise<void> {
  const created = await runScriptedTurn(environment, agent, uniqueName("dockercreate"), {
    startContainer: `docker run -d --name ${container} alpine:3.20 sleep 600`,
  });
  assertSuccess(created.startContainer);
  assert.equal(
    await hostDockerHas("container", container),
    true,
    "the agent's container runs on the host daemon",
  );
  assert.ok(
    await withTimeout(agent.reload(), 60_000, `reload agent ${agent.id}`),
    "reopening returned no snapshot",
  );
  const token = uniqueName("dockerreopen");
  const calls = await runScriptedTurn(environment, agent, token, {
    execIntoOwnContainer: `docker exec ${container} echo still-mine-${token}`,
  });
  assertSuccess(calls.execIntoOwnContainer);
  assert.ok(
    calls.execIntoOwnContainer.output.includes(`still-mine-${token}`),
    `expected the container output: ${calls.execIntoOwnContainer.output}`,
  );
}

async function assertArchiveRemovedEverything(names: AgentDockerNames): Promise<void> {
  await waitFor(
    "the archived agent's container to be removed",
    async () => !(await hostDockerHas("container", names.container)),
  );
  await waitFor(
    "the archived agent's network to be removed",
    async () => !(await hostDockerHas("network", names.network)),
  );
  await waitFor(
    "the archived agent's volume to be removed",
    async () => !(await hostDockerHas("volume", names.volume)),
  );
}
