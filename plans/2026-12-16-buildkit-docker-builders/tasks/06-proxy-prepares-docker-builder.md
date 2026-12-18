# Task 06: Docker daemon proxy prepares and watches the Docker builder

**Objective:** When buildx inspects an agent's Docker builder by name, the agent's Docker daemon proxy provisions it (answering a 500 with the reason when that fails), and every exec stream into the Docker builder keeps it busy for the idle watchdog.

**Dependencies:** tasks 02, 03, 04, 05.

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/docker-builders.ts`
- Create: `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-inspect.ts`
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts` (`DockerProxyContext`)
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts` (`DockerDaemonProxyOptions`, `proxyContext`)
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts` (`relayHttpRequest`)
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts` (`joinUpgradedStreams`)
- Modify: `src/runtime-security/docker-access/agent-proxy-registry.ts` (`AgentProxyRegistryDependencies`, `startAgentProxy`)
- Modify: `src/runtime-security/docker-access/docker-access.ts` (`createDockerAccess`)
- Modify: `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts` (`ProxyFixture`, `startFixture`, `eventually`)
- Test: `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts` (create)
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts` (create)

**Interfaces:**
- Consumes: `createDockerBuilderProvisioner`, `createDockerBuilderImage`, `createDockerBuilderIdleWatchdog`, `dockerBuilderIdleMs`, `dockerBuilderNameFor`, `inspectDockerBuilderContainer`, `stopDockerBuilderContainer`, `AgentDockerObjects.dockerBuilder()`.
- Produces (used by tasks 07, 08):
  - `interface AgentDockerBuilder { readonly name: DockerBuilderName; provision(): Promise<void>; watchExecConnection(containerId: ContainerId): (() => void) | null }` — `provision` provisions the Docker builder (task 04), then restarts the idle watchdog's countdown unless a connection is open; `watchExecConnection` returns the release function when `containerId` is the recorded Docker builder, else `null`.
  - `interface DockerBuilders { forAgent(agentId, objects): AgentDockerBuilder; pullImageInBackground(): void; startIdleWatchdog(agentId, objects): Promise<void>; stopIdleWatchdog(agentId): void; close(): void }`
  - `createDockerBuilders(deps: { logger: DockerAccessLogger; daemonSocket: DockerDaemonSocket; idleMs: number }): DockerBuilders`
  - `DockerDaemonProxyOptions.dockerBuilder: AgentDockerBuilder` (required) and `DockerProxyContext.dockerBuilder`.
  - `AgentProxyRegistryDependencies.dockerBuilders: DockerBuilders`.
  - Test support: `ProxyFixture.builderName: DockerBuilderName`, `startFixture(t, options?: { idleMs?: number })`, `eventually(check: () => boolean, label: string, ms?: number): Promise<void>`.

- [ ] **Step 1: Extend the proxy test support**

In `proxy-test-support.ts`:

- Add imports:

```ts
import {
  createDockerBuilders,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builders.ts";
import { DEFAULT_DOCKER_BUILDER_IDLE_MS } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts";
import {
  dockerBuilderNameFor,
  type DockerBuilderName,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
```

- Add `readonly builderName: DockerBuilderName;` to `ProxyFixture`.
- Replace `startFixture` with:

```ts
export async function startFixture(
  t: TestContext,
  options: { readonly idleMs?: number } = {},
): Promise<ProxyFixture> {
  const directory = await temporaryDirectory(t, "docker-proxy-");
  const daemon = await startFakeDockerDaemon(directory);
  daemon.addContainer("other-db", OTHER_CONTAINER_ID);
  const paseoHome = await resolveDirectoryPath(directory, "Paseo home directory");
  const resources = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentIdFrom("agent-1"),
  );
  const warnings: string[] = [];
  const logger = { warn: (message: string) => warnings.push(message) };
  const dockerBuilders = createDockerBuilders({
    logger,
    daemonSocket: {
      available: async () => unixSocketPath(daemon.socketPath, "Docker daemon socket"),
    },
    idleMs: options.idleMs ?? DEFAULT_DOCKER_BUILDER_IDLE_MS,
  });
  const proxy = await startDockerDaemonProxy({
    socketPath: proxySocketPathIn(directory),
    daemon: daemonClientFor(daemon),
    objects: resources,
    dockerBuilder: dockerBuilders.forAgent(agentIdFrom("agent-1"), resources),
    logger,
  });
  t.after(async () => {
    dockerBuilders.close();
    await proxy.close();
    await daemon.close();
  });
  return { daemon, proxy, resources, warnings, builderName: dockerBuilderNameFor(agentIdFrom("agent-1")) };
}

/** Polls `check` every 10 ms until it returns true; rejects with `label` after `ms`. */
export async function eventually(check: () => boolean, label: string, ms = 3_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}
```

- [ ] **Step 2: Write the failing tests**

Create `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`:

```ts
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
} from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { DOCKER_BUILDER_IMAGE } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import {
  createDockerBuilders,
  type DockerBuilders,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builders.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { unixSocketPath } from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";
import { eventually, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

const IDLE_MS = 80;
const AGENT_ID = agentIdFrom("agent-1");
const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);

interface Fixture {
  readonly daemon: FakeDockerDaemon;
  readonly builders: DockerBuilders;
  readonly warnings: string[];
}

async function createFixture(t: TestContext, daemonAvailable = true): Promise<Fixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "docker-builders-"));
  const warnings: string[] = [];
  const builders = createDockerBuilders({
    logger: { warn: (message) => warnings.push(message) },
    daemonSocket: {
      available: async () =>
        daemonAvailable ? unixSocketPath(daemon.socketPath, "Docker daemon socket") : null,
    },
    idleMs: IDLE_MS,
  });
  t.after(async () => {
    builders.close();
    await daemon.close();
  });
  return { daemon, builders, warnings };
}

function emptyObjects(agent = AGENT_ID): AgentDockerObjects {
  return createAgentDockerObjects(
    {
      agentId: agent,
      containers: [],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
      dockerBuilder: null,
    },
    async () => {},
  );
}

function stops(daemon: FakeDockerDaemon): number {
  return daemon.received.filter((entry) => entry.path.endsWith("/stop")).length;
}

test("a Docker builder that was prepared and never connected to stops after the idle time", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.forAgent(AGENT_ID, emptyObjects()).provision();
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  await eventually(() => daemon.container(BUILDER_NAME)?.running === false, "the builder to stop");
});

test("an exec connection into the Docker builder keeps it running until the connection closes", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const objects = emptyObjects();
  const builder = builders.forAgent(AGENT_ID, objects);
  await builder.provision();
  const id = objects.dockerBuilder();
  assert.ok(id !== null);
  const release = builder.watchExecConnection(id);
  assert.ok(release !== null);
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 3));
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  release();
  await eventually(() => daemon.container(BUILDER_NAME)?.running === false, "the builder to stop");
});

test("an exec connection into any other container is not Docker builder activity", async (t) => {
  const { builders } = await createFixture(t);
  const builder = builders.forAgent(AGENT_ID, emptyObjects());
  const other = parseContainerId("d".repeat(64));
  assert.ok(other !== null);
  assert.equal(builder.watchExecConnection(other), null);
});

test("at plugin start a running Docker builder is stopped once idle and a stopped one gets no stop request", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const runningId = parseContainerId("a".repeat(64));
  const stoppedId = parseContainerId("b".repeat(64));
  assert.ok(runningId !== null && stoppedId !== null);
  daemon.addContainer("running-builder", runningId, { image: DOCKER_BUILDER_IMAGE, running: true });
  daemon.addContainer("stopped-builder", stoppedId, { image: DOCKER_BUILDER_IMAGE, running: false });
  const running = emptyObjects(agentIdFrom("agent-running"));
  const stopped = emptyObjects(agentIdFrom("agent-stopped"));
  await running.recordDockerBuilder(runningId);
  await stopped.recordDockerBuilder(stoppedId);
  await builders.startIdleWatchdog(agentIdFrom("agent-running"), running);
  await builders.startIdleWatchdog(agentIdFrom("agent-stopped"), stopped);
  await eventually(() => daemon.container("running-builder")?.running === false, "the stop");
  assert.equal(stops(daemon), 1);
});

test("an agent without a Docker builder gets no stop request at plugin start", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.startIdleWatchdog(AGENT_ID, emptyObjects());
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 2));
  assert.equal(stops(daemon), 0);
});

test("an archived agent's running Docker builder is not stopped once its idle watchdog is stopped", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.forAgent(AGENT_ID, emptyObjects()).provision();
  builders.stopIdleWatchdog(AGENT_ID);
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 3));
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("a failed background pull is reported and not thrown", async (t) => {
  const { daemon, builders, warnings } = await createFixture(t);
  daemon.pullStatus = 500;
  builders.pullImageInBackground();
  await eventually(() => warnings.length > 0, "the pull warning");
  assert.match(warnings[0], /^nono-paseo: .*pulling the Docker builder image.*status 500/);
});

test("the background pull makes the pinned image available", async (t) => {
  const { daemon, builders } = await createFixture(t);
  builders.pullImageInBackground();
  await eventually(() => daemon.hasImage(DOCKER_BUILDER_IMAGE), "the pull");
});

test("provisioning the Docker builder fails with the reason when the Docker daemon is unavailable", async (t) => {
  const { builders } = await createFixture(t, false);
  await assert.rejects(
    builders.forAgent(AGENT_ID, emptyObjects()).provision(),
    /Docker daemon is unavailable/,
  );
});
```

Create `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  UPGRADE_HEADERS,
  eventually,
  messageOf,
  openRawConnection,
  rawRequest,
  send,
  startFixture,
  textUntil,
} from "./proxy-test-support.ts";

/** The Docker daemon proxy's handling of an agent's Docker builder: provisioning on inspect and exec activity. */

function creations(daemon: { readonly received: readonly { method: string; path: string }[] }) {
  return daemon.received.filter(
    (entry) => entry.method === "POST" && entry.path.startsWith("/containers/create"),
  ).length;
}

test("inspecting the agent's Docker builder by name creates, records, and starts it before the inspect is answered", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 200, reply.text);
  const id = (reply.json as { Id: string }).Id;
  assert.equal(fixture.resources.dockerBuilder(), id);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
});

test("inspecting another container does not create a Docker builder", async (t) => {
  const fixture = await startFixture(t);
  await send(fixture, "GET", "/v1.56/containers/other-db/json");
  assert.equal(creations(fixture.daemon), 0);
  assert.equal(fixture.resources.dockerBuilder(), null);
});

test("starting a container named like the Docker builder does not create it", async (t) => {
  const fixture = await startFixture(t);
  await send(fixture, "POST", `/v1.56/containers/${fixture.builderName}/start`);
  assert.equal(creations(fixture.daemon), 0);
});

test("an inspect finds a stopped Docker builder and starts it again", async (t) => {
  const fixture = await startFixture(t);
  await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  await send(fixture, "POST", `/v1.56/containers/${fixture.builderName}/stop`);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, false);
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 200, reply.text);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
  assert.equal(creations(fixture.daemon), 1);
});

test("an inspect that cannot prepare the Docker builder is answered 500 with the reason", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createStatus = 500;
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 500);
  assert.match(
    messageOf(reply),
    /^nono-paseo: could not prepare the agent's Docker builder: creating the Docker builder container failed with status 500/,
  );
  assert.ok(fixture.warnings.includes(messageOf(reply)));
});

test("an exec stream into the Docker builder keeps it running and its close lets it stop when idle", async (t) => {
  const fixture = await startFixture(t, { idleMs: 150 });
  await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  const exec = await send(
    fixture,
    "POST",
    `/v1.56/containers/${fixture.builderName}/exec`,
    '{"Cmd":["buildctl","dial-stdio"],"AttachStdin":true,"AttachStdout":true}',
  );
  assert.equal(exec.status, 201, exec.text);
  const execId = (exec.json as { Id: string }).Id;
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest("POST", `/v1.56/exec/${execId}/start`, '{"Detach":false,"Tty":false}', UPGRADE_HEADERS),
  );
  assert.match(await textUntil(socket, (text) => text.includes("\r\n\r\n")), /^HTTP\/1\.1 101/);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
  socket.destroy();
  await eventually(
    () => fixture.daemon.container(fixture.builderName)?.running === false,
    "the Docker builder to stop",
  );
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-builder/docker-builders.test.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
Expected: FAIL — `Cannot find module …/docker-builders.ts`.

- [ ] **Step 4: Implement `DockerBuilders`**

Create `src/runtime-security/docker-access/docker-builder/docker-builders.ts`:

```ts
import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { DockerAccessLogger } from "../docker-access-logger.ts";
import { createDockerDaemonClient, type DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerDaemonSocket } from "../docker-daemon-socket.ts";
import type { ContainerId } from "../docker-object-id.ts";
import {
  inspectDockerBuilderContainer,
  stopDockerBuilderContainer,
} from "./docker-builder-container.ts";
import { createDockerBuilderIdleWatchdog } from "./docker-builder-idle-watchdog.ts";
import { createDockerBuilderProvisioner } from "./docker-builder-provisioner.ts";
import { createDockerBuilderImage } from "./docker-builder-image.ts";
import { dockerBuilderNameFor, type DockerBuilderName } from "./docker-builder-name.ts";

/**
 * The plugin-wide Docker builders: composes the pinned image, each agent's provisioning, and the
 * idle watchdog, and gives each agent's Docker daemon proxy its view of its own Docker builder.
 */

/** One agent's Docker builder as its Docker daemon proxy sees it. */
export interface AgentDockerBuilder {
  readonly name: DockerBuilderName;
  /**
   * Provisions the Docker builder (it exists, is current, and runs), then restarts its idle
   * watchdog's countdown unless an exec connection is open. Rejects with the reason when it cannot.
   */
  provision(): Promise<void>;
  /**
   * Counts an exec connection into `containerId` as Docker builder activity when it is the
   * agent's recorded Docker builder; returns the function to call when the connection closes, or
   * `null` for any other container.
   */
  watchExecConnection(containerId: ContainerId): (() => void) | null;
}

/** The Docker builders of every agent in one plugin process. */
export interface DockerBuilders {
  /** Returns the agent's Docker builder, bound to the agent's Docker objects. */
  forAgent(agentId: AgentId, objects: AgentDockerObjects): AgentDockerBuilder;
  /** Starts pulling the pinned image; a failed pull is reported and otherwise ignored. */
  pullImageInBackground(): void;
  /**
   * Starts the agent's idle watchdog when its recorded Docker builder is running. Never rejects: a
   * failed check is reported.
   */
  startIdleWatchdog(agentId: AgentId, objects: AgentDockerObjects): Promise<void>;
  /** Stops the agent's idle watchdog and forgets the agent; used when it is archived. */
  stopIdleWatchdog(agentId: AgentId): void;
  /** Cancels every idle countdown; running Docker builders are left running. */
  close(): void;
}

/** What the Docker builders need from the plugin process. */
export interface DockerBuildersDependencies {
  readonly logger: DockerAccessLogger;
  /** The host's Docker daemon socket check. */
  readonly daemonSocket: DockerDaemonSocket;
  /** How long a Docker builder may have no exec connection before it is stopped. */
  readonly idleMs: number;
}

/** Creates the Docker builders of one plugin process. */
export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBuilders {
  const image = createDockerBuilderImage();
  const objectsByAgent = new Map<AgentId, AgentDockerObjects>();

  async function daemon(): Promise<DockerDaemonClient> {
    const socket = await deps.daemonSocket.available();
    if (socket === null) throw new Error("the Docker daemon is unavailable");
    return createDockerDaemonClient(socket);
  }

  async function stopBuilder(agentId: AgentId): Promise<void> {
    const id = objectsByAgent.get(agentId)?.dockerBuilder() ?? null;
    if (id !== null) await stopDockerBuilderContainer(await daemon(), id);
  }

  const idleWatchdog = createDockerBuilderIdleWatchdog({
    idleMs: deps.idleMs,
    stopDockerBuilder: stopBuilder,
    logger: deps.logger,
  });

  return {
    forAgent(agentId, objects) {
      objectsByAgent.set(agentId, objects);
      const provisioner = createDockerBuilderProvisioner({ agentId, objects, daemon, image });
      return {
        name: dockerBuilderNameFor(agentId),
        async provision() {
          await provisioner.provision();
          idleWatchdog.start(agentId);
        },
        watchExecConnection: (containerId) =>
          objects.dockerBuilder() === containerId ? idleWatchdog.connectionOpened(agentId) : null,
      };
    },
    pullImageInBackground() {
      void daemon()
        .then((client) => image.ensurePresent(client))
        .catch((error: unknown) => {
          deps.logger.warn(
            `nono-paseo: pulling the Docker builder image failed (${describeError(error)}); it is pulled again when a build needs it`,
          );
        });
    },
    async startIdleWatchdog(agentId, objects) {
      objectsByAgent.set(agentId, objects);
      const id = objects.dockerBuilder();
      if (id === null) return;
      try {
        const state = await inspectDockerBuilderContainer(await daemon(), id);
        if (state?.running === true) idleWatchdog.start(agentId);
      } catch (error) {
        deps.logger.warn(
          `nono-paseo: could not check the Docker builder of agent "${agentId}" at plugin start (${describeError(error)}); it is checked again when the agent builds`,
        );
      }
    },
    stopIdleWatchdog(agentId) {
      idleWatchdog.stop(agentId);
      objectsByAgent.delete(agentId);
    },
    close() {
      idleWatchdog.close();
    },
  };
}
```

The failed-pull test expects `pulling the Docker builder image.*status 500`; `makePresent` fails with `pulling moby/buildkit@sha… failed with status 500`, so the full message reads `pulling the Docker builder image failed (pulling moby/buildkit@… failed with status 500)`, which matches `/pulling the Docker builder image.*status 500/`.

- [ ] **Step 5: Wire the proxy**

Create `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-inspect.ts`:

```ts
import { describeError } from "../../error-description.ts";
import { targetContainerReference } from "../request-policy/docker-route-path.ts";
import type { DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import type { DockerProxyContext } from "./docker-request-decision.ts";
import type { ProxyErrorReply } from "./proxy-error-reply.ts";

/**
 * Provisions the agent's Docker builder when buildx inspects it by name.
 */

/**
 * buildx always inspects the Docker builder's container before connecting and retries while it
 * is missing or stopped, so the inspect is the moment to create or start it. Only a container
 * inspect naming the agent's Docker builder triggers provisioning; every other request is
 * untouched.
 *
 * Returns the 500 reply when provisioning fails (also logged), otherwise `null`.
 */
export async function provisionDockerBuilderOnInspect(
  matched: DockerRouteMatch,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (matched.policy.route.name !== "container-inspect") return null;
  const reference: string = targetContainerReference(matched);
  if (reference !== context.dockerBuilder.name) return null;
  try {
    await context.dockerBuilder.provision();
    return null;
  } catch (error) {
    const message = `nono-paseo: could not prepare the agent's Docker builder: ${describeError(error)}`;
    context.logger.warn(message);
    return { kind: "error", status: 500, message };
  }
}
```

`docker-request-decision.ts`: add `import type { AgentDockerBuilder } from "../docker-builder/docker-builders.ts";` and to `DockerProxyContext`:

```ts
  /** The agent's Docker builder: provisioned on its inspect, and busy while an exec stream into it is open. */
  readonly dockerBuilder: AgentDockerBuilder;
```

`docker-daemon-proxy.ts`: import the same type; add to `DockerDaemonProxyOptions`:

```ts
  /** The agent's Docker builder. */
  readonly dockerBuilder: AgentDockerBuilder;
```

and to `proxyContext`: `dockerBuilder: options.dockerBuilder,`.

`http-request-relay.ts`: import `provisionDockerBuilderOnInspect` from `./provision-docker-builder-on-inspect.ts` and, in `relayHttpRequest`, directly after the `if (isDeny(matched)) { … }` block and before `readRequestBody` and `decideRequest`:

```ts
  const builderFailure = await provisionDockerBuilderOnInspect(matched, context);
  if (builderFailure !== null) {
    req.resume();
    return sendErrorReply(res, builderFailure);
  }
```

Keep this step before `decideRequest`. `decideRequest` resolves the container reference against the daemon and denies a name the daemon does not know with 404 `no such container`, so on the first build the inspect of a not yet created Docker builder would be refused before provisioning ran. Provisioning first creates and records the Docker builder, so the same request's resolution then finds a container the agent owns and forwards the inspect.

`upgrade-request-relay.ts`: import `targetExecId` from `../request-policy/docker-route-path.ts`; in `joinUpgradedStreams`, after `const body = forwardedBodyText(forwarded.allowed.request);` add `watchDockerBuilderConnection(forwarded, socket, context);` and add after `joinUpgradedStreams`:

```ts
/**
 * An exec stream into the agent's Docker builder is build activity: the Docker builder counts as
 * busy until the client's connection closes.
 */
function watchDockerBuilderConnection(
  forwarded: ForwardedDockerRequest,
  socket: Duplex,
  context: DockerProxyContext,
): void {
  const routeMatch = forwarded.request.routeMatch;
  if (routeMatch.policy.route.name !== "exec-start") return;
  const exec = forwarded.resolved.execInstance(targetExecId(routeMatch));
  const release =
    exec === null ? null : context.dockerBuilder.watchExecConnection(exec.containerId);
  if (release !== null) socket.once("close", release);
}
```

`agent-proxy-registry.ts`: import `type DockerBuilders`; add `readonly dockerBuilders: DockerBuilders;` (doc: "The plugin-wide Docker builders.") to `AgentProxyRegistryDependencies`; in `startAgentProxy` pass `dockerBuilder: deps.dockerBuilders.forAgent(agentId, objects),` to `startDockerDaemonProxy`.

`docker-access.ts`: import `createDockerBuilders` and `dockerBuilderIdleMs`; in `createDockerAccess`:

```ts
  const env = deps.env ?? process.env;
  const daemonSocket = createDockerDaemonSocket(env, deps.logger);
  ...
  const dockerBuilders = createDockerBuilders({
    logger: deps.logger,
    daemonSocket,
    idleMs: dockerBuilderIdleMs(env),
  });
  const proxyRegistry = createAgentProxyRegistry({ ..., dockerBuilders });
```

and `shutdown`:

```ts
    async shutdown() {
      await proxyRegistry.stopAll();
      await cleanUp.finish();
      dockerBuilders.close();
    },
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm test && pnpm run typecheck`
Expected: PASS (all proxy suites, the new builder suites, and the existing Docker access suites).

- [ ] **Step 7: Commit**

```bash
pnpm run format
git add src test
git commit -m "Have the Docker daemon proxy prepare and watch the agent's Docker builder"
```
