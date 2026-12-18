# Task 09: Integration suite for BuildKit builds

**Objective:** The Docker integration suite proves, inside a real sandboxed agent, that BuildKit builds work through the agent's Docker builder and that the boundaries hold.

**Dependencies:** tasks 01–08 (the complete feature). This task runs the full gate.

**Files:**
- Modify: `test/integration/Dockerfile`
- Modify: `test/integration/support/container.ts` (`configureContainer` environment)
- Create: `test/integration/support/host-docker.ts`
- Create: `test/integration/support/docker-refusal.ts`
- Create: `test/integration/scenarios/docker-builds.ts`
- Modify: `test/integration/scenarios/docker-access.ts` (use the shared helpers, new environment assertion)
- Modify: `test/integration/profile-application.test.ts` (register the scenario)
- Modify: `docs/TESTING.md`

**Interfaces:**
- Produces: `hostDocker(args): Promise<string>`, `hostDockerHas(kind, name): Promise<boolean>`, `hostDockerContainerRunning(name): Promise<boolean>` (`support/host-docker.ts`); `assertDockerRefused(call, label): void` (`support/docker-refusal.ts`); `scenarioDockerBuilds(t, environment): Promise<void>` (`scenarios/docker-builds.ts`).

The integration suite is the verification for this task: there are no unit tests to write first. The scenario below is the failing test for the missing environment pieces (buildx and compose plugins in the image, the idle override).

**Implementation verification items (spec):** (1) buildx stops retrying and shows the message when the inspect returns 500; (2) the Docker builder starts in the suite's Linux daemon — if AppArmor or anything else needs more than `seccomp=unconfined`, **stop and ask for a design decision instead of widening the configuration**; (3) `docker buildx create` with `DOCKER_HOST` at the real socket only inspects the container and needs no BuildKit connection (the unit-tested launch path already depends on this; the scenario confirms it in a real daemon). Report the outcome of each in the task report. Item (1) is automated by `assertFailedProvisioningIsReported` below: a second agent creates its own container under its Docker builder's name, so provisioning fails with a 409 name conflict, and the scenario asserts that `docker buildx build` fails within 15 seconds with the `nono-paseo: could not prepare the agent's Docker builder:` message instead of retrying for about 20 seconds. If the Docker request policy refuses that container name, stop and report it instead of changing the policy.

- [ ] **Step 1: Give the disposable image the buildx and compose plugins**

In `test/integration/Dockerfile`, directly after the existing `COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker` line add:

```dockerfile
# buildx runs on the host side (the plugin writes the buildx builder definition) and inside
# sandboxed turns (`docker buildx build`, `docker compose build`).
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins
```

and extend the final `RUN nono --version …` check with `&& docker buildx version && docker compose version` after `&& docker --version`.

In `test/integration/support/container.ts`, add to the `.withEnvironment({ … })` object in `configureContainer`:

```ts
      // A short idle time lets the suite observe the Docker builder stopping and starting again.
      NONO_PASEO_DOCKER_BUILDER_IDLE_MS: "20000",
```

- [ ] **Step 2: Share the host Docker helpers**

Create `test/integration/support/host-docker.ts`:

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Runs the host's `docker` against the host daemon and returns its output. */
export async function hostDocker(args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("docker", [...args]);
  return stdout;
}

/** True when the host daemon knows the object; `kind` is `container`, `network`, `volume`, or `image`. */
export async function hostDockerHas(kind: string, name: string): Promise<boolean> {
  try {
    await execFileAsync("docker", [kind, "inspect", name]);
    return true;
  } catch {
    return false;
  }
}

/** True when the host daemon has the container and it is running. */
export async function hostDockerContainerRunning(name: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("docker", [
      "container",
      "inspect",
      "--format",
      "{{.State.Running}}",
      name,
    ]);
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}
```

Create `test/integration/support/docker-refusal.ts`:

```ts
import assert from "node:assert/strict";
import type { ToolCallResult } from "./sandboxed-turn.ts";

/** Asserts a sandboxed Docker command failed with a `nono-paseo:` refusal. */
export function assertDockerRefused(call: ToolCallResult | undefined, label: string): void {
  assert.ok(call, `missing tool call for ${label}`);
  assert.notEqual(call.exitCode, 0, `expected Docker to refuse ${label}: ${call.output}`);
  assert.match(
    call.output,
    /nono-paseo:/,
    `expected a nono-paseo refusal for ${label}: ${call.output}`,
  );
}
```

In `scenarios/docker-access.ts`: delete the local `execFileAsync`, `hostDocker`, `hostDockerHas`, and `assertDockerRefused` definitions and the now unused `execFile` and `promisify` imports; import `hostDocker`, `hostDockerHas` from `../support/host-docker.ts` and `assertDockerRefused` from `../support/docker-refusal.ts`. Change the environment command in `assertDockerRunSucceeds` and its assertion to:

```ts
    `printf 'DOCKER_HOST=%s RYUK=%s BUILDKIT=%s BUILDER=%s CONFIG=%s\\n' "$DOCKER_HOST" "$TESTCONTAINERS_RYUK_DISABLED" "$DOCKER_BUILDKIT" "$BUILDX_BUILDER" "$BUILDX_CONFIG"`,
```

```ts
  assert.match(
    environmentOutput,
    /RYUK=true BUILDKIT= BUILDER=nono-paseo CONFIG=\/\S*nono-paseo\/docker\/agents\/[0-9a-f]{16}\/buildx/,
    environmentOutput,
  );
```

- [ ] **Step 3: Write the scenario**

Create `test/integration/scenarios/docker-builds.ts`:

```ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor } from "../support/commands.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import {
  hostDocker,
  hostDockerContainerRunning,
  hostDockerHas,
} from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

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
  const agent = await createAgent(environment, "docker-builds-name-taken", "docker builds name taken");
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
```

In `profile-application.test.ts`, import `scenarioDockerBuilds` from `./scenarios/docker-builds.ts` and, directly after the `a sandboxed agent uses Docker without host access` step, add:

```ts
  await runStep(t, "a sandboxed agent builds images with BuildKit through its Docker builder", () =>
    scenarioDockerBuilds(t, environment),
  );
```

- [ ] **Step 4: Update `docs/TESTING.md`**

After the paragraph that starts `pnpm test:integration runs the built dist/` add:

```markdown
The integration image carries the Docker CLI with its buildx and compose plugins, and the daemon
runs with `NONO_PASEO_DOCKER_BUILDER_IDLE_MS=20000` (a test-only override of the Docker builder's
15-minute idle time) so the suite can watch an idle Docker builder stop and start again. The
BuildKit scenario pulls `moby/buildkit` and the `docker/dockerfile` frontend, so it also needs
outbound network, and the Docker builder (rootless, `seccomp=unconfined`) must be able to start on
the host daemon.
```

- [ ] **Step 5: Run the full gate**

Run, in order:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command exits 0; the integration run reports the new subtest `a sandboxed agent builds images with BuildKit through its Docker builder` passing. If the Docker builder cannot start (AppArmor or any other restriction beyond `seccomp=unconfined`), stop and report the daemon's error: the design decision is the user's. Record the three implementation verification items in the report; item (1) passes when `assertFailedProvisioningIsReported` passes.

- [ ] **Step 6: Commit**

```bash
pnpm run format
git add test docs/TESTING.md
git commit -m "Prove BuildKit builds through the Docker builder in the integration suite"
```
