# 07 — Verify Docker access in sandboxed agents

**Objective:** The Docker integration harness mounts the host Docker socket into the disposable Paseo container (with group access for the unprivileged user) and adds the Docker CLI to the image; real sandboxed turns verify allowed use, host-bind/privileged/foreign-exec refusals, and archive cleanup.

**Branch:** `feature/14-docker-access`.

**Files:**
- Modify: `test/integration/Dockerfile` (Docker CLI stage copy, socket-group build arg, version check)
- Modify: `test/integration/support/container.ts` (host socket bind mount, gid build arg, writability probe)
- Create: `test/integration/scenarios/docker-access.ts`
- Modify: `test/integration/profile-application.test.ts` (register the scenario step)

**Interfaces:**
- Consumes: the shipped plugin behavior from tasks 01–06; existing integration support (`createAgent`, `archiveAgent`, `runScriptedTurn`, `assertSuccess`, `uniqueName`, `withTimeout`, `waitFor`).
- Produces: one new suite step, `"a sandboxed agent uses Docker without host access"`, running on its own agent that it archives at the end, leaving the suite's main agent untouched for later steps.

- [ ] **Step 1: Add the Docker CLI and socket group to the disposable image**

In `test/integration/Dockerfile`, after the nono `COPY --from=nono ...` line, add:

```dockerfile
# The Docker CLI is what sandboxed turns run; it talks to the host daemon through the
# plugin's per-agent proxy socket (mounted below), never to a raw daemon socket.
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
```

(If the `docker:29-cli` tag cannot be pulled in this environment, use the exact patch tag
`docker:29.9.3-cli` instead and note the substitution in the commit body; the CLI only needs to
negotiate an API version at or below the reviewed pin.)

After the OpenCode install `RUN` block (still as root, before `ENV HOME=...`), add:

```dockerfile
# The host Docker socket is bind-mounted at runtime; the build arg carries its host group id
# so the unprivileged fixture user can be added to that group in the image.
ARG DOCKER_SOCKET_GID=
RUN set -eux; \
    if [ -n "${DOCKER_SOCKET_GID}" ]; then \
      group_name="$(getent group "${DOCKER_SOCKET_GID}" | cut -d: -f1)"; \
      if [ -z "${group_name}" ]; then \
        groupadd -g "${DOCKER_SOCKET_GID}" dockerhost; \
        group_name=dockerhost; \
      fi; \
      usermod -aG "${group_name}" paseo; \
    fi
```

Add `docker --version` to the final verification `RUN` (append `&& docker --version` to the
`nono --version && ...` chain).

- [ ] **Step 2: Mount the host socket in the test container**

In `test/integration/support/container.ts`:

1. Add `realpathSync` to the `node:fs` import.
2. Add the resolver and a writability probe:

```ts
function resolveHostDockerSocket(): string {
  const dockerHost = process.env["DOCKER_HOST"];
  const raw =
    dockerHost !== undefined && dockerHost.startsWith("unix://")
      ? dockerHost.slice("unix://".length)
      : "/var/run/docker.sock";
  return realpathSync(raw);
}
```

3. In `startContainer`, compute the socket path and gid, pass the build arg, and probe after
start:

```ts
export async function startContainer(t: TestContext): Promise<ContainerHandle> {
  assertBuiltArtifact();
  const logs: string[] = [];
  const hostDockerSocket = resolveHostDockerSocket();
  const image = await GenericContainer.fromDockerfile(INTEGRATION_DIR, "Dockerfile")
    .withCache(false)
    .withBuildArgs({ DOCKER_SOCKET_GID: String(statSync(hostDockerSocket).gid) })
    .build();
  const container = await configureContainer(image, logs, hostDockerSocket).start();
  const probe = await container.exec(["test", "-w", "/var/run/docker.sock"], { user: "paseo" });
  assert.equal(
    probe.exitCode,
    0,
    "the unprivileged fixture user cannot write to the mounted Docker socket; " +
      "apply the root-chmod fallback from the Docker access plan task 07",
  );
  ...
}
```

4. Thread the socket path through `configureContainer(image, logs, hostDockerSocket)` and add the
bind mount to its chain:

```ts
    .withBindMounts([{ source: hostDockerSocket, target: "/var/run/docker.sock", mode: "rw" }])
```

**Fallback (only if the probe fails on the development host, e.g. Docker Desktop socket modes):**
apply exactly this variant, then re-run the probe:
- In `configureContainer`, change `.withUser("paseo")` to `.withUser("root")`.
- Replace the startup command's daemon launch: prefix the whole command with
  `chmod 0666 /var/run/docker.sock && `, insert `chown -R paseo:paseo /home/paseo && ` after the
  materialize command, and replace `paseo daemon run --home "${PASEO_HOME}"` with
  `runuser -u paseo -- paseo daemon run --home "${PASEO_HOME}"`. The disposable container is
  test-only; `execInContainer` still forces user `paseo` for probes, and the daemon still runs as
  `paseo` via `runuser`.
- Keep the probe assertion; it must pass before proceeding either way.

- [ ] **Step 3: Write the Docker access scenario**

Create `test/integration/scenarios/docker-access.ts`:

```ts
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor, withTimeout } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { uniqueName } from "../support/fixture-worktree.ts";
import {
  assertSuccess,
  runScriptedTurn,
  type ToolCallResult,
} from "../support/sandboxed-turn.ts";

const execFileAsync = promisify(execFile);

async function hostDocker(args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("docker", [...args]);
  return stdout;
}

async function hostContainerExists(name: string): Promise<boolean> {
  try {
    await execFileAsync("docker", ["inspect", name]);
    return true;
  } catch {
    return false;
  }
}

function assertDockerDenied(call: ToolCallResult | undefined, label: string): void {
  assert.ok(call, `missing tool call for ${label}`);
  assert.equal(call.name, "shell");
  assert.notEqual(call.exitCode, 0, `expected docker to refuse: ${label}: ${call.output}`);
  assert.match(call.output, /nono-paseo:/, `expected a nono-paseo refusal for ${label}: ${call.output}`);
}

/**
 * Proves a covered agent can build and run containers through its Docker proxy while host bind
 * mounts, privileged mode, and exec into a harness-started container stay refused, and that an
 * owned container survives reopen but is removed when the agent is archived. The scenario runs
 * on its own agent and archives it, leaving the suite's main agent untouched.
 */
export async function scenarioDockerAccess(t: TestContext, environment: Environment): Promise<void> {
  const agent = await createAgent(environment, "docker-access", "docker access integration");
  const harnessContainer = uniqueName("nono-paseo-harness");
  const ownedContainer = uniqueName("nono-paseo-owned");
  let archived = false;
  try {
    await hostDocker(["run", "-d", "--name", harnessContainer, "alpine:3.20", "sleep", "600"]);
    t.diagnostic(`harness container started on the host daemon: ${harnessContainer}`);

    await assertDockerRunSucceeds(environment, agent);
    await assertHostEscapesRefused(environment, agent, harnessContainer);
    await assertOwnedContainerSurvivesReopen(environment, agent, ownedContainer);

    await archiveAgent(environment, agent.id);
    archived = true;
    await waitFor(
      "the archived agent's owned container to be removed",
      async () => !(await hostContainerExists(ownedContainer)),
    );
  } finally {
    if (!archived) {
      await archiveAgent(environment, agent.id).catch(() => undefined);
    }
    await hostDocker(["rm", "-f", harnessContainer]).catch(() => undefined);
    await hostDocker(["rm", "-f", ownedContainer]).catch(() => undefined);
  }
}

async function assertDockerRunSucceeds(
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const token = uniqueName("dockerok");
  const calls = await runScriptedTurn(environment, agent, token, [
    `docker run --rm alpine:3.20 echo docker-access-ok-${token}`,
    `printf 'DOCKER_HOST=%s RYUK=%s BUILDKIT=%s\\n' "$DOCKER_HOST" "$TESTCONTAINERS_RYUK_DISABLED" "$DOCKER_BUILDKIT"`,
  ]);
  assertSuccess(calls.get(0));
  assert.ok(
    calls.get(0)?.output.includes(`docker-access-ok-${token}`),
    `expected the container output: ${calls.get(0)?.output}`,
  );
  assertSuccess(calls.get(1));
  const environmentOutput = calls.get(1)?.output ?? "";
  assert.match(
    environmentOutput,
    /DOCKER_HOST=unix:\/\/.*nono-paseo\/docker\/[0-9a-f]{16}\.sock/,
    `expected the proxy DOCKER_HOST: ${environmentOutput}`,
  );
  assert.match(environmentOutput, /RYUK=true BUILDKIT=0/, environmentOutput);
}

async function assertHostEscapesRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  harnessContainer: string,
): Promise<void> {
  const token = uniqueName("dockerdenied");
  const calls = await runScriptedTurn(environment, agent, token, [
    "docker run --rm -v /etc:/host-root alpine:3.20 cat /host-root/hostname",
    "docker run --rm --privileged alpine:3.20 true",
    `docker exec ${harnessContainer} true`,
  ]);
  assertDockerDenied(calls.get(0), "host bind mount");
  assertDockerDenied(calls.get(1), "privileged container");
  assertDockerDenied(calls.get(2), "exec into a harness-started container");
}

async function assertOwnedContainerSurvivesReopen(
  environment: Environment,
  agent: PaseoAgentHandle,
  ownedContainer: string,
): Promise<void> {
  const createToken = uniqueName("dockercreate");
  const created = await runScriptedTurn(environment, agent, createToken, [
    `docker run -d --name ${ownedContainer} alpine:3.20 sleep 600`,
  ]);
  assertSuccess(created.get(0));
  assert.equal(await hostContainerExists(ownedContainer), true, "the owned container runs on the host daemon");

  const reopened = await withTimeout(agent.reload(), 60_000, `reload agent ${agent.id}`);
  assert.ok(reopened, "reopening returned no snapshot");

  const token = uniqueName("dockerowned");
  const calls = await runScriptedTurn(environment, agent, token, [
    `docker exec ${ownedContainer} echo owned-ok-${token}`,
  ]);
  assertSuccess(calls.get(0));
  assert.ok(
    calls.get(0)?.output.includes(`owned-ok-${token}`),
    `expected the owned container output: ${calls.get(0)?.output}`,
  );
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
This is the spec's success criterion executed for real: `docker run --rm alpine echo ok` inside a
covered agent succeeds (legacy builder, image pull through the proxy, hijacked attach piped),
while `-v /etc:/h`, `--privileged`, and `docker exec` into the harness container are refused with
`nono-paseo:` messages, and the owned container is gone after archive.

Failure handling while running this step (apply the first that matches, then re-run):
- Socket probe assertion from Step 2 fails → apply the root-chmod fallback exactly as written
  there.
- The success turn fails with Docker config/plugin errors naming `~/.docker` → the CLI cannot
  read its config under the profile. Apply the `DOCKER_CONFIG` extension: in `container-access.ts`
  `ensureProxySocket`, create `<paseoHome>/nono-paseo/docker-client-config` (mode 0700) when
  starting the proxy; thread a `dockerConfigDirectory` through `ApplyProfileOptions` into
  `BuildNonoLaunchCommandInput` as `--read <dir>` before `--`; add
  `DOCKER_CONFIG=<dir>` to `dockerEnvironmentForSocket` only when the socket path is present.
  Add a unit assertion in `container-access.test.ts` that the launch with Docker access carries
  `--read <configDir>` and `DOCKER_CONFIG`, then re-run Steps 5's gate.
- The environment turn shows an empty `DOCKER_HOST` → the request env is not reaching the harness
  through the wrap. Do not invent a nono flag (the installed nono has no `--env` passthrough);
  instead record the failure output and stop: this is the spec's stated verification fallback
  point, and the correct fix is in how Paseo/nono pass request env, reported to the user rather
  than hacked around in the proxy.
- Timeout (suite limit is 20 minutes): read the container failure diagnostics the suite prints
  (`collectContainerFailureDiagnostics`) before changing code; the first-pull `alpine:3.20` layer
  download through the proxy is the usual slow step on a cold daemon.

- [ ] **Step 6: Commit**

```bash
git add test/integration/Dockerfile test/integration/support/container.ts test/integration/scenarios/docker-access.ts test/integration/profile-application.test.ts
git commit -m "test: verify Docker access in sandboxed agents"
```

(If the `DOCKER_CONFIG` fallback was needed, include its `src/` and unit-test files in this commit
and adjust the message to `test: verify Docker access in sandboxed agents` still — one logical
change: making the real CLI work in the sandbox.)
