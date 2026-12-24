# Task 6: Prove local build bases and document them

**Objective:** Prove the behaviour with real buildx in the integration suite and document it with its limits.

**Dependencies:** Tasks 1 to 5.

**Files:**

- Modify: `README.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/features/docker-access.md`
- Modify: `test/integration/profile-application.test.ts`
- Create: `test/integration/scenarios/docker-local-build-bases.ts`

**Interfaces:**

- Consumes: The built plugin; the existing `runScriptedTurn`, `assertSuccess`, `createAgent`, `archiveAgent`, `waitFor`, and `hostDocker` helpers.
- Produces: `scenarioDockerLocalBuildBases(t: TestContext, environment: Environment): Promise<void>`

**Notes:**

- `registry.invalid` never resolves, so a build from it can only succeed through the mirror.
- The glossary entries are already committed with this plan. Do not change them.

Diffs show the lines to change with their context. New files are complete. Follow `docs/CODING_GUIDELINES.md`.

- [ ] **Step 1: Add the integration scenario**

Change `test/integration/profile-application.test.ts`:

```diff
@@ -10,6 +10,7 @@ import { scenarioDeniedPaths } from "./scenarios/denied-paths.ts";
 import { scenarioDockerAccess } from "./scenarios/docker-access.ts";
 import { scenarioDockerBuilds } from "./scenarios/docker-builds.ts";
 import { scenarioDockerCompose } from "./scenarios/docker-compose.ts";
+import { scenarioDockerLocalBuildBases } from "./scenarios/docker-local-build-bases.ts";
 import { scenarioDockerWorkspaceMounts } from "./scenarios/docker-workspace-mounts.ts";
 import { scenarioNonoServer } from "./scenarios/nono-server.ts";
 import { scenarioOpenCodePlaywrightProfile } from "./scenarios/opencode-playwright-profile.ts";
@@ -82,6 +83,9 @@ async function runSuite(t: TestContext, environment: Environment): Promise<void>
   await runStep(t, "a sandboxed agent builds images with BuildKit through its Docker builder", () =>
     scenarioDockerBuilds(t, environment),
   );
+  await runStep(t, "a sandboxed agent builds images from images it built or tagged before", () =>
+    scenarioDockerLocalBuildBases(t, environment),
+  );
   await runStep(
     t,
     "a sandboxed agent runs a Docker Compose project through its Docker daemon proxy",
```

Create `test/integration/scenarios/docker-local-build-bases.ts`:

```ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor } from "../support/commands.ts";
import { DOCKER_BUILDER_IDLE_MS } from "../support/container.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import {
  hostDocker,
  hostDockerContainerRunning,
  hostDockerOutput,
} from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving an agent's Docker builder uses the images the agent built, loaded, or
// tagged as build bases, and no other image of the daemon.

/** Names and paths of one scenario run. */
interface BaseNames {
  /** The image the agent builds first and uses as a base. */
  readonly base: string;
  /** The same image tagged with another Docker registry host. */
  readonly baseOnOtherHost: string;
  /** The image built from a base. */
  readonly derived: string;
  /** An image only the host tagged. */
  readonly foreign: string;
  readonly directory: string;
  /** The agent's Docker builder container, named from the agent's path key. */
  readonly builder: string;
}

const PUBLIC_IMAGE = "alpine:3.20";
const IDLE_STOP_TIMEOUT_MS = DOCKER_BUILDER_IDLE_MS + 60_000;

/**
 * An agent builds an image and then builds others from it: directly, without any build cache, after
 * its Docker builder stopped when idle, after rebuilding the base, and from a tag on another registry
 * host. A public base still works, and an image only the host tagged is not found. Runs on its own
 * agent and archives it.
 */
export async function scenarioDockerLocalBuildBases(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-local-bases", "docker local build bases");
  const names = baseNames(agent.id);
  try {
    await assertBuildsFromOwnImage(environment, agent, names);
    await assertBuildsAfterIdleStop(environment, agent, names);
    await assertBuildsFromRebuiltImage(environment, agent, names);
    await assertBuildsFromOtherRegistryHost(environment, agent, names);
    await assertOnlyOwnImagesAreServed(environment, agent, names);
  } catch (error) {
    t.diagnostic(await hostDockerOutput(["logs", "--tail", "50", names.builder]));
    throw error;
  } finally {
    await archiveAgent(environment, agent.id).catch(() => undefined);
    const images = [names.base, names.baseOnOtherHost, names.derived, names.foreign];
    await hostDocker(["rmi", "-f", ...images]).catch(() => undefined);
  }
}

function baseNames(agentId: string): BaseNames {
  const token = uniqueName("base");
  const key = createHash("sha256").update(agentId, "utf8").digest("hex").slice(0, 16);
  return {
    base: `nono-paseo-${token}:base`,
    baseOnOtherHost: `registry.invalid/nono-paseo/${token}:base`,
    derived: `nono-paseo-${token}:derived`,
    foreign: `nono-paseo-${token}:foreign`,
    directory: `${WORKTREE}/local-bases`,
    builder: `nono-paseo-${key}-builder`,
  };
}

/** Builds the base with `content` in /base. */
function buildBase(names: BaseNames, content: string): string {
  const dockerfile = `FROM ${PUBLIC_IMAGE}\\nRUN echo ${content} > /base\\n`;
  return `mkdir -p ${names.directory} && printf '%b' '${dockerfile}' | docker buildx build --load -t ${names.base} -f - ${names.directory}`;
}

/** Builds the derived image from `base`; its build prints /base when there is one. */
function buildFrom(names: BaseNames, base: string, options = ""): string {
  const dockerfile = `FROM ${base}\\nRUN cat /base 2>/dev/null || echo no-base\\n`;
  return `printf '%b' '${dockerfile}' | docker buildx build --progress=plain ${options} --load -t ${names.derived} -f - ${names.directory}`;
}

async function assertBuildsFromOwnImage(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("ownbase"), {
    buildBase: buildBase(names, "first-base"),
    buildDerived: buildFrom(names, names.base),
    pruneBuildCache: "docker buildx prune --all --force",
    buildWithoutCache: buildFrom(names, names.base, "--pull --no-cache"),
  });
  assertSuccess(calls.buildBase);
  assertSuccess(calls.buildDerived);
  assert.match(calls.buildDerived.output, /first-base/);
  assertSuccess(calls.pruneBuildCache);
  assertSuccess(calls.buildWithoutCache);
  assert.match(calls.buildWithoutCache.output, /first-base/);
}

async function assertBuildsAfterIdleStop(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  await waitFor(
    "the idle Docker builder to stop",
    async () => !(await hostDockerContainerRunning(names.builder)),
    IDLE_STOP_TIMEOUT_MS,
  );
  const calls = await runScriptedTurn(environment, agent, uniqueName("idlebase"), {
    buildAfterIdleStop: buildFrom(names, names.base, "--no-cache"),
  });
  assertSuccess(calls.buildAfterIdleStop);
  assert.match(calls.buildAfterIdleStop.output, /first-base/);
}

async function assertBuildsFromRebuiltImage(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("rebuiltbase"), {
    rebuildBase: buildBase(names, "second-base"),
    buildDerived: buildFrom(names, names.base),
  });
  assertSuccess(calls.rebuildBase);
  assertSuccess(calls.buildDerived);
  assert.match(calls.buildDerived.output, /second-base/);
}

async function assertBuildsFromOtherRegistryHost(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("otherhost"), {
    tagBase: `docker tag ${names.base} ${names.baseOnOtherHost}`,
    buildDerived: buildFrom(names, names.baseOnOtherHost, "--no-cache"),
  });
  assertSuccess(calls.tagBase);
  assertSuccess(calls.buildDerived);
  assert.match(calls.buildDerived.output, /second-base/);
}

async function assertOnlyOwnImagesAreServed(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  await hostDocker(["tag", names.base, names.foreign]);
  const calls = await runScriptedTurn(environment, agent, uniqueName("foreignbase"), {
    buildFromPublicImage: buildFrom(names, "busybox:1.37"),
    buildFromForeignImage: buildFrom(names, names.foreign),
  });
  assertSuccess(calls.buildFromPublicImage);
  assert.match(calls.buildFromPublicImage.output, /no-base/);
  assert.notEqual(
    calls.buildFromForeignImage.exitCode,
    0,
    `an image only the host tagged was served: ${calls.buildFromForeignImage.output}`,
  );
  assert.match(calls.buildFromForeignImage.output, /failed to resolve source metadata/);
}
```

- [ ] **Step 2: Run the checks**

Run these three together; they do not depend on each other:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
```

Expected: all pass. Fix formatting with `pnpm run format`.

- [ ] **Step 3: Build, then run the integration suite**

The suite tests `dist/`, so the build must finish first. The suite takes about 2.5 minutes with cached
images; start it in the background and write Step 4 meanwhile.

```bash
pnpm build && pnpm test:integration
```

Expected: 19 tests pass, among them "a sandboxed agent builds images from images it built or tagged
before". If Docker is unavailable, report the command and its exit code; do not count it as a pass.

- [ ] **Step 4: Update the documentation**

Change `README.md`:

```diff
@@ -251,6 +251,11 @@ the agent first builds, lists containers, or buildx inspects it,
 stops after 15 minutes without a build, and removes when the agent is archived. It is one of the
 agent's Docker objects, so builds cannot reach another agent's builds or the daemon's own BuildKit.
 
+A Dockerfile can be `FROM` an image the agent built, loaded, or tagged earlier, without a registry.
+Images built on the host or by other agents are not found this way; tag them from the agent first.
+The [feature map](docs/features/docker-access.md#the-agents-own-images-as-build-bases) lists the
+limits.
+
 Containers, networks, and volumes an agent creates are its agent Docker objects: the Docker daemon
 proxy recognises containers and networks by full ID and volumes by name, they survive the agent
 closing and reopening (the proxy keeps listening until the agent is archived), they are shown in
```

Change `docs/ARCHITECTURE.md`:

```diff
@@ -21,7 +21,8 @@ context](contexts/runtime-security/CONTEXT.md).
   the per-agent Docker daemon proxy and its Docker request policy; determining and serving each
   agent's Docker workspace mounts; creating, starting, idling, and removing each agent's Docker
   builder, writing its buildx builder definition, and preparing its Docker client configuration
-  directory.
+  directory; recording each agent's Agent Docker images and serving them as build bases through the
+  Docker image mirror.
 
 ## Hook boundary
 
@@ -61,6 +62,11 @@ and escaping it further needs a kernel
 exploit against the Docker host or VM kernel
 (see [ADR 0004](adr/0004-buildkit-through-per-agent-docker-builders.md)).
 
+The Docker image mirror runs inside the Docker builder, which the agent controls, so the plugin
+treats every image request from it as untrusted and copies only Agent Docker images whose names still
+point to the recorded image. The plugin's own commands in the Docker builder run as its non-root
+default user (see [ADR 0010](adr/0010-local-build-bases-through-docker-image-mirror.md)).
+
 ### OpenCode Playwright profile
 
 - **Location:** `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`. It decides the sandbox
```

Change `docs/features/docker-access.md`:

```diff
@@ -41,6 +41,29 @@ documented in [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md).
 - When `docker buildx create` fails at launch, the launch keeps `DOCKER_BUILDKIT=0` and gets no
   buildx variables, so builds use the legacy builder.
 
+### The agent's own images as build bases
+
+- A build can be `FROM` an image the agent built, loaded, or tagged earlier, under any name,
+  including names with a Docker registry host such as `ghcr.io/me/app:dev`. The proxy records these
+  Agent Docker images, and the Docker image mirror in the Docker builder serves them to BuildKit.
+- An image is served only while its name points to the recorded image. For anything else BuildKit
+  asks the image's registry.
+- When buildx inspects the Docker builder, the plugin opens the Docker image mirror channel. The
+  first image on a new Docker registry host also restarts the Docker builder, which keeps the build
+  cache. The restart waits until no build is running; until then a build from that host fails as if
+  the image did not exist.
+- An image is copied into the Docker builder when a build first needs it. The copy is removed after
+  the image stops being the agent's.
+- Not covered:
+  - images the agent did not build, load, or tag, such as images built on the host;
+  - results that are never loaded, such as `--push` or `--output type=local`;
+  - `FROM` between images of one bake or Compose build, which need bake's
+    `contexts = { A = "target:a" }` or Compose's `additional_contexts: service:a`;
+  - `FROM` by digest, unless the Docker builder already has a copy;
+  - quiet legacy builds (`DOCKER_BUILDKIT=0 docker build -q`), whose reply names no tag; and
+  - images from before the plugin recorded them, until they are built or tagged again.
+- It needs Docker 25 or newer, whose image exports contain an OCI layout.
+
 ## Docker client configuration
 
 - Each opening of an agent with Docker access gets a Docker client configuration directory
@@ -80,6 +103,11 @@ documented in [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md).
 - `src/runtime-security/docker-access/docker-builder/` — the Docker builder: its name and pinned
   image, container configuration and daemon calls, provisioning it, the idle watchdog, the
   plugin-wide `DockerBuilders`, and the per-agent buildx builder definition written at launch.
+- `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts` — prepares an agent's
+  Docker image mirror before a build and provides the images it asks for;
+  `docker-image-mirror-scripts.ts` holds the shell scripts that run in the Docker builder.
+- `src/runtime-security/docker-access/docker-daemon-proxy/agent-docker-image-recording.ts` — records
+  Agent Docker images while load, tag, and build replies are relayed.
 - `src/runtime-security/docker-access/docker-client-configuration.ts` — prepares each agent's
   Docker client configuration directory and its compose/buildx Docker CLI plugin links.
 - `src/runtime-security/docker-access/docker-cli-plugins.ts` — lists the host CLI's Docker CLI
@@ -117,6 +145,9 @@ documented in [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md).
 - [ADR 0006](../adr/0006-provision-docker-builder-on-container-list.md) — provision the Docker
   builder on the first container list as well as the first inspect, so `docker ps` shows it (and
   reduced listing rows carry `Created`).
+- [ADR 0010](../adr/0010-local-build-bases-through-docker-image-mirror.md) — the Docker builder gets
+  the agent's own images through a Docker image mirror, not through the daemon's BuildKit, a Docker
+  socket, or a registry on the host.
 - A failed `docker buildx create` at launch is logged and the launch keeps `DOCKER_BUILDKIT=0`
   without the buildx grant, so builds fall back to the legacy builder.
 - Provisioning happens on the container inspect that buildx always makes before it connects and
```

- [ ] **Step 5: Check it by hand on macOS with Docker Desktop**

Ask the user to install the built plugin and run this in a sandboxed OpenCode agent:

```bash
mkdir -p /tmp/base-check
printf 'FROM alpine:3.20\nRUN echo local-base > /base\n' | docker buildx build --load -t base-check:a -f - /tmp/base-check
printf 'FROM base-check:a\nRUN cat /base\n' | docker buildx build --progress=plain --load -t base-check:b -f - /tmp/base-check
docker buildx prune --all --force
printf 'FROM base-check:a\nRUN cat /base\n' | docker buildx build --progress=plain --pull --no-cache --load -t base-check:b -f - /tmp/base-check
docker rmi base-check:a base-check:b
```

Expected: both builds of `base-check:b` print `local-base`. Without a macOS host, report this check as
not run.

- [ ] **Step 6: Commit**

```bash
git add README.md \
  docs/ARCHITECTURE.md \
  docs/features/docker-access.md \
  test/integration/profile-application.test.ts \
  test/integration/scenarios/docker-local-build-bases.ts
git commit -m "test: prove local build bases and document them (#52)"
```
