import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor, withTimeout } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { uniqueName } from "../support/fixture-worktree.ts";
import { assertSuccess, runScriptedTurn, type ToolCallResult } from "../support/sandboxed-turn.ts";

const execFileAsync = promisify(execFile);

/** Names of the Docker objects one scenario run creates through the agent's Docker daemon proxy. */
interface AgentDockerNames {
  readonly container: string;
  readonly network: string;
  readonly volume: string;
}

async function hostDocker(args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("docker", [...args]);
  return stdout;
}

/** True when the host daemon knows the object; `kind` is `container`, `network`, or `volume`. */
async function hostDockerHas(kind: string, name: string): Promise<boolean> {
  try {
    await execFileAsync("docker", [kind, "inspect", name]);
    return true;
  } catch {
    return false;
  }
}

function assertDockerRefused(call: ToolCallResult | undefined, label: string): void {
  assert.ok(call, `missing tool call for ${label}`);
  assert.notEqual(call.exitCode, 0, `expected Docker to refuse ${label}: ${call.output}`);
  assert.match(
    call.output,
    /nono-paseo:/,
    `expected a nono-paseo refusal for ${label}: ${call.output}`,
  );
}

/**
 * An agent of a supported provider runs containers and uses its own network and volume through its
 * Docker daemon proxy; host bind mounts, privileged mode, and exec into a container the harness
 * started are refused; the agent's container survives a reopen; archiving the agent removes its
 * container, network, and volume. Runs on its own agent and archives it.
 */
export async function scenarioDockerAccess(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-access", "docker access integration");
  const harnessContainer = uniqueName("nono-paseo-harness");
  const names: AgentDockerNames = {
    container: uniqueName("nono-paseo-agent"),
    network: uniqueName("nono-paseo-net"),
    volume: uniqueName("test-data"),
  };
  let archived = false;
  try {
    await hostDocker(["run", "-d", "--name", harnessContainer, "alpine:3.20", "sleep", "600"]);
    t.diagnostic(`harness container started on the host daemon: ${harnessContainer}`);
    await assertDockerRunSucceeds(environment, agent);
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
  }
}

async function assertDockerRunSucceeds(
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const token = uniqueName("dockerok");
  const calls = await runScriptedTurn(environment, agent, token, {
    runContainer: `docker run --rm alpine:3.20 echo docker-access-ok-${token}`,
    printDockerEnvironment: `printf 'DOCKER_HOST=%s RYUK=%s BUILDKIT=%s\\n' "$DOCKER_HOST" "$TESTCONTAINERS_RYUK_DISABLED" "$DOCKER_BUILDKIT"`,
  });
  assertSuccess(calls.runContainer);
  assert.ok(
    calls.runContainer.output.includes(`docker-access-ok-${token}`),
    `expected the container output: ${calls.runContainer.output}`,
  );
  assertSuccess(calls.printDockerEnvironment);
  const environmentOutput = calls.printDockerEnvironment.output;
  assert.match(
    environmentOutput,
    /DOCKER_HOST=unix:\/\/.*nono-paseo\/docker\/[0-9a-f]{16}\.sock/,
    environmentOutput,
  );
  assert.match(environmentOutput, /RYUK=true BUILDKIT=0/, environmentOutput);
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
  assertDockerRefused(calls.bindMountHost, "a host bind mount");
  assertDockerRefused(calls.runPrivileged, "a privileged container");
  assertDockerRefused(calls.execIntoHarnessContainer, "exec into a container the harness started");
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
