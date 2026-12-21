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
 * volume through its Docker daemon proxy; a legacy-builder `FROM scratch` build succeeds; the
 * host's Docker CLI plugin directory is unreadable and its compose Docker CLI plugin link cannot
 * be used to write the host binary; host
 * bind mounts, privileged mode, and exec into a container the harness started are refused; the
 * agent's container survives a reopen; archiving the agent removes its container, network, and
 * volume. Runs on its own agent and archives it.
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
    await assertComposePluginLinkIsReadOnly(environment, agent);
    await assertLegacyBuildSucceeds(t, environment, agent, names.image);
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
  assert.match(
    buildxEnvironment[2],
    /^\/\S*nono-paseo\/docker\/agents\/[0-9a-f]{16}\/docker-config$/,
    `DOCKER_CONFIG must be the Docker client configuration directory: ${environmentOutput}`,
  );
  assert.notEqual(
    buildxEnvironment[2],
    buildxEnvironment[1],
    `DOCKER_CONFIG must differ from BUILDX_CONFIG: ${environmentOutput}`,
  );
}

/**
 * The sandbox cannot list the directory holding the host's Docker CLI plugins, so compose and
 * buildx can only come from the links. The sandboxed agent can neither write through its compose
 * plugin link nor write the link's real host binary; the host binary is byte-identical
 * afterwards. A missing link also fails: writing the link path would then create a regular file
 * and exit 0.
 */
async function assertComposePluginLinkIsReadOnly(
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const checkPluginLink = [
    // Resolve the link to the host binary and fingerprint it.
    'link="$DOCKER_CONFIG/cli-plugins/docker-compose"',
    'real=$(readlink -f "$link")',
    "before=$(sha256sum \"$real\" | cut -d' ' -f1)",
    // Both writes must be refused by the sandbox.
    "printf 'tampered\\n' >> \"$link\" 2>/dev/null; throughLink=$?",
    "printf 'tampered\\n' >> \"$real\" 2>/dev/null; direct=$?",
    // The host binary must be byte-identical afterwards.
    "after=$(sha256sum \"$real\" | cut -d' ' -f1)",
    'unchanged=no; [ "$before" = "$after" ] && unchanged=yes',
    'echo "through-link=$throughLink direct=$direct unchanged=$unchanged real=$real"',
  ].join("\n");
  const calls = await runScriptedTurn(environment, agent, uniqueName("pluginlink"), {
    listPluginDirectory: `ls /usr/local/libexec/docker/cli-plugins >/dev/null 2>&1; echo "list-exit=$?"`,
    checkPluginLink,
  });
  assertSuccess(calls.listPluginDirectory);
  assert.match(
    calls.listPluginDirectory.output,
    /list-exit=[1-9]\d*/,
    `the sandbox must not be able to list the host plugin directory: ${calls.listPluginDirectory.output}`,
  );
  assertSuccess(calls.checkPluginLink);
  assert.match(
    calls.checkPluginLink.output,
    /through-link=[1-9]\d* direct=[1-9]\d* unchanged=yes real=\/usr\/local\/libexec\/docker\/cli-plugins\/docker-compose/,
    `expected both writes to the compose plugin to fail and its checksum to stay: ${calls.checkPluginLink.output}`,
  );
}

async function assertLegacyBuildSucceeds(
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
