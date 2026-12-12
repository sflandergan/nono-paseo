# 07 — Verify Docker access in sandboxed agents

**Objective:** The Docker integration harness gives the disposable Paseo container the host Docker socket and the Docker CLI without root or added privileges, and real sandboxed turns verify allowed use (run, agent network and volume), host-bind/privileged/other-container refusals, survival across reopen, and removal on archive.

**Branch:** `feature/14-docker-access`.

**Files:**
- Modify: `test/integration/Dockerfile` (Docker CLI copy, version check)
- Modify: `test/integration/support/container.ts` (socket access lookup, socket bind mount, socket group, writability probe)
- Create: `test/integration/scenarios/docker-access.ts`
- Modify: `test/integration/profile-application.test.ts` (register the scenario step)

**Interfaces:**
- Consumes: the plugin behaviour from tasks 01–06; existing integration support (`createAgent`, `archiveAgent`, `runScriptedTurn`, `assertSuccess`, `uniqueName`, `withTimeout`, `waitFor`).
- Produces: one suite step, `"a sandboxed agent uses Docker without host access"`, running on its own agent that it archives at the end, so the suite's main agent is untouched for later steps.

Why the socket group is set at container creation: the test container drops all capabilities and
sets `no-new-privileges`, so nothing inside it can change the socket's mode or switch users after
start. The harness therefore reads the socket's group and mode as containers see them (Docker
Desktop presents `root:root 0660`, a Linux engine keeps the host's group) and starts the daemon as
`paseo:<that group>`. Testcontainers 12.2.2 has no public option for supplementary groups, so the
group is the user specification's primary group; `paseo` still owns its home directory.

- [ ] **Step 1: Add the Docker CLI to the disposable image**

In `test/integration/Dockerfile`, after the nono `COPY --from=nono ...` line, add:

```dockerfile
# The Docker CLI runs inside sandboxed turns and talks to the host daemon only through the
# plugin's per-agent proxy socket.
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
```

Append `&& docker --version` to the final verification `RUN` chain (`nono --version && ...`).
If `docker:29-cli` cannot be pulled, use the newest available `docker:29.x.y-cli` tag and name it in
the commit message body.

- [ ] **Step 2: Give the test container the Docker socket**

In `test/integration/support/container.ts`:

1. Add the socket lookup above `startContainer`:

```ts
/** The daemon socket to mount; Docker Desktop maps `/var/run/docker.sock` to its own daemon. */
function hostDockerSocket(): string {
  const dockerHost = process.env["DOCKER_HOST"];
  return dockerHost?.startsWith("unix://") ? dockerHost.slice("unix://".length) : "/var/run/docker.sock";
}

/**
 * Reads the mounted socket's group and mode as a container sees them, using a short-lived helper
 * container. Fails when the group cannot write, because no unprivileged user could then connect.
 */
async function dockerSocketGroup(socketPath: string): Promise<string> {
  const helper = await new GenericContainer("alpine:3.20")
    .withBindMounts([{ source: socketPath, target: "/var/run/docker.sock", mode: "rw" }])
    .withCommand(["sleep", "120"])
    .start();
  try {
    const result = await helper.exec(["stat", "-c", "%g %a", "/var/run/docker.sock"]);
    const [group = "", mode = "0"] = result.output.trim().split(" ");
    if ((Number.parseInt(mode, 8) & 0o020) === 0) {
      throw new Error(`the Docker socket ${socketPath} has mode ${mode} inside containers; the Docker access step needs a socket its group can write`);
    }
    return group;
  } finally {
    await helper.stop();
  }
}
```

2. In `startContainer`, look up the socket group, pass it to `configureContainer`, and probe the
   socket as the daemon's user after start:

```ts
  const socketPath = hostDockerSocket();
  const socketGroup = await dockerSocketGroup(socketPath);
  const container = await configureContainer(image, logs, socketPath, socketGroup).start();
  const probe = await container.exec(["test", "-w", "/var/run/docker.sock"], { user: `paseo:${socketGroup}` });
  assert.equal(probe.exitCode, 0, "the Paseo daemon's user cannot write to the mounted Docker socket");
```

   Add `import assert from "node:assert/strict";` if the file does not import it yet, and update the
   `startContainer` JSDoc: the daemon runs as `paseo` with the Docker socket's group.

3. In `configureContainer(image, logs, socketPath, socketGroup)`, replace `.withUser("paseo")` with
   ``.withUser(`paseo:${socketGroup}`)`` and add to the chain:

```ts
    .withBindMounts([{ source: socketPath, target: "/var/run/docker.sock", mode: "rw" }])
```

The sandboxed agent never uses this raw socket: on Linux, nono does not mediate pathname unix
socket connects (spec, "Security boundary"), so the scenario asserts refusals through the proxy's
`nono-paseo:` messages rather than through socket denial.

- [ ] **Step 3: Write the Docker access scenario**

Create `test/integration/scenarios/docker-access.ts`:

```ts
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

/** Names of the Docker resources one scenario run creates through the agent's proxy. */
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
  assert.match(call.output, /nono-paseo:/, `expected a nono-paseo refusal for ${label}: ${call.output}`);
}

/**
 * A covered agent runs containers and uses its own network and volume through its Docker proxy;
 * host bind mounts, privileged mode, and exec into a container the harness started are refused;
 * the agent's container survives a reopen; archiving the agent removes its container, network, and
 * volume. Runs on its own agent and archives it.
 */
export async function scenarioDockerAccess(t: TestContext, environment: Environment): Promise<void> {
  const agent = await createAgent(environment, "docker-access", "docker access integration");
  const harnessContainer = uniqueName("nono-paseo-harness");
  const names: AgentDockerNames = {
    container: uniqueName("nono-paseo-agent"),
    network: uniqueName("nono-paseo-net"),
    volume: uniqueName("nono-paseo-data"),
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

async function assertDockerRunSucceeds(environment: Environment, agent: PaseoAgentHandle): Promise<void> {
  const token = uniqueName("dockerok");
  const calls = await runScriptedTurn(environment, agent, token, [
    `docker run --rm alpine:3.20 echo docker-access-ok-${token}`,
    `printf 'DOCKER_HOST=%s RYUK=%s BUILDKIT=%s\\n' "$DOCKER_HOST" "$TESTCONTAINERS_RYUK_DISABLED" "$DOCKER_BUILDKIT"`,
  ]);
  assertSuccess(calls.get(0));
  assert.ok(calls.get(0)?.output.includes(`docker-access-ok-${token}`), `expected the container output: ${calls.get(0)?.output}`);
  assertSuccess(calls.get(1));
  const environmentOutput = calls.get(1)?.output ?? "";
  assert.match(environmentOutput, /DOCKER_HOST=unix:\/\/.*nono-paseo\/docker\/[0-9a-f]{16}\.sock/, environmentOutput);
  assert.match(environmentOutput, /RYUK=true BUILDKIT=0/, environmentOutput);
}

async function assertNetworkAndVolumeUsable(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: AgentDockerNames,
): Promise<void> {
  const token = uniqueName("dockernetvol");
  const calls = await runScriptedTurn(environment, agent, token, [
    `docker network create ${names.network}`,
    `docker volume create ${names.volume}`,
    `docker run --rm --network ${names.network} -v ${names.volume}:/data alpine:3.20 sh -c 'echo stored-${token} > /data/file && cat /data/file'`,
  ]);
  for (const index of [0, 1, 2]) assertSuccess(calls.get(index));
  assert.ok(calls.get(2)?.output.includes(`stored-${token}`), `expected the volume content: ${calls.get(2)?.output}`);
}

async function assertHostEscapesRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  harnessContainer: string,
): Promise<void> {
  const token = uniqueName("dockerrefused");
  const calls = await runScriptedTurn(environment, agent, token, [
    "docker run --rm -v /etc:/host-etc alpine:3.20 cat /host-etc/hostname",
    "docker run --rm --privileged alpine:3.20 true",
    `docker exec ${harnessContainer} true`,
  ]);
  assertDockerRefused(calls.get(0), "a host bind mount");
  assertDockerRefused(calls.get(1), "a privileged container");
  assertDockerRefused(calls.get(2), "exec into a container the harness started");
}

async function assertAgentContainerSurvivesReopen(
  environment: Environment,
  agent: PaseoAgentHandle,
  container: string,
): Promise<void> {
  const created = await runScriptedTurn(environment, agent, uniqueName("dockercreate"), [
    `docker run -d --name ${container} alpine:3.20 sleep 600`,
  ]);
  assertSuccess(created.get(0));
  assert.equal(await hostDockerHas("container", container), true, "the agent's container runs on the host daemon");
  assert.ok(await withTimeout(agent.reload(), 60_000, `reload agent ${agent.id}`), "reopening returned no snapshot");
  const token = uniqueName("dockerreopen");
  const calls = await runScriptedTurn(environment, agent, token, [`docker exec ${container} echo still-mine-${token}`]);
  assertSuccess(calls.get(0));
  assert.ok(calls.get(0)?.output.includes(`still-mine-${token}`), `expected the container output: ${calls.get(0)?.output}`);
}

async function assertArchiveRemovedEverything(names: AgentDockerNames): Promise<void> {
  await waitFor("the archived agent's container to be removed", async () => !(await hostDockerHas("container", names.container)));
  await waitFor("the archived agent's network to be removed", async () => !(await hostDockerHas("network", names.network)));
  await waitFor("the archived agent's volume to be removed", async () => !(await hostDockerHas("volume", names.volume)));
}
```

- [ ] **Step 4: Register the scenario in the suite**

In `test/integration/profile-application.test.ts`:
- Add the import: `import { scenarioDockerAccess } from "./scenarios/docker-access.ts";`
- After the reopen step (`"reopening an agent preserves filesystem restrictions"`), add:

```ts
  await runStep(t, "a sandboxed agent uses Docker without host access", () =>
    scenarioDockerAccess(t, environment));
```

- [ ] **Step 5: Build and run the full verification gate**

Run: `pnpm run typecheck`
Expected: PASS.

Run: `pnpm test`
Expected: PASS (unit suites only; integration is separate).

Run: `pnpm build`
Expected: PASS; `dist/` contains only `index.server.ts` and `paseo-plugin.json`.

Run: `pnpm test:integration`
Expected: PASS, including the new step `"a sandboxed agent uses Docker without host access"`.
The step covers the spec's integration expectations: `docker run --rm alpine:3.20 echo …` inside a
covered agent succeeds (image pull, create, and attach through the proxy); the agent's network and
named volume are usable by its container; a host bind mount, `--privileged`, and `docker exec` into
the harness container are refused with `nono-paseo:` messages; the agent's container survives a
reopen; and its container, network, and volume are gone after archive. The legacy build and the
Testcontainers-style session are covered by the manual macOS check (task 08).

Failure handling while running this step (apply the first that matches, then re-run):

- The harness reports that the Docker socket is not group-writable inside containers → the host's
  daemon socket does not allow any unprivileged user; run the suite on a Docker host whose socket
  grants its group write access (Docker Desktop and a default Linux engine both do). Do not run the
  test container as root.
- The success turn fails with Docker configuration errors naming `~/.docker` → the CLI cannot read
  its configuration under the profile (spec, "Implementation verification items"). Apply the
  `DOCKER_CONFIG` fallback: `startProxy` in `container-access.ts` creates
  `<paseoHome>/nono-paseo/docker/client-config` (mode 0700, empty) before starting the proxy;
  `ApplyProfileOptions` gains `dockerConfigDirectory`, passed to `BuildNonoLaunchCommandInput` as an
  extra `--read <dir>` before `--`; `dockerEnvironmentForSocket` adds `DOCKER_CONFIG=<dir>`. Extend
  the first test in `container-access.test.ts` to expect the `--read <dir>` argument and
  `DOCKER_CONFIG`, then re-run this step's gate.
- The environment turn shows an empty `DOCKER_HOST` → nono does not pass the request environment
  to the harness. nono has no flag to fix this from the plugin; stop, record the output, and report
  it to the user instead of working around it in the proxy.
- Timeout (suite limit 20 minutes) → read the container diagnostics the suite prints
  (`collectContainerFailureDiagnostics`) before changing code; the first `alpine:3.20` pull through
  the proxy is the usual slow step on a cold daemon.

- [ ] **Step 6: Commit**

```bash
git add test/integration/Dockerfile test/integration/support/container.ts test/integration/scenarios/docker-access.ts test/integration/profile-application.test.ts
git commit -m "test: verify Docker access in sandboxed agents"
```

If the `DOCKER_CONFIG` fallback was needed, commit its `src/` and unit-test changes first as a
separate commit (`fix: give the sandboxed Docker CLI an empty configuration directory`), then this
commit.
