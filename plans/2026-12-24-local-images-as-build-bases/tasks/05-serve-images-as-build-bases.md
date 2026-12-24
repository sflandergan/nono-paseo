# Task 5: Serve an agent's images as build bases

**Objective:** Before buildx connects, prepare the Docker image mirror and open its channel, and answer its requests with the images the agent owns.

**Dependencies:** Tasks 1 to 4.

**Files:**

- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts`
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builders.ts`
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts`
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts`
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`
- Modify: `src/runtime-security/docker-access/docker-image-lookup.ts`
- Modify: `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`
- Create: `test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts`
- Modify: `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
- Modify: `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts`

**Interfaces:**

- Consumes: `AgentDockerObjects.dockerImages`, `.dockerImage`, `.forgetDockerImage`, and `dockerRegistryHostOf` (Task 1); `lookUpDockerImageId` (Task 2); the mirror commands and `copyNameOf` (Task 3); `openDockerBuilderExec`, `runInDockerBuilder`, and `copyDockerImage` (Task 4).
- Produces:
  - `docker-image-lookup.ts`: `lookUpDockerImageIds(daemon): Promise<ReadonlyMap<DockerImageName, DockerImageId>>`
  - `docker-image-mirror-channel.ts`: `openDockerImageMirrorChannel(daemon, containerId, provideImage): Promise<DockerImageMirrorChannel>`
  - `docker-image-mirror.ts`: `createDockerImageMirror(deps): DockerImageMirror` with `prepare(containerId)`, `closeChannel()`, and `close()`
  - `AgentDockerBuilder.prepareForBuild(): Promise<void>`; `DockerBuilderIdleWatchdog.hasOpenConnection(agentId): boolean`; `restartDockerBuilderContainer(daemon, id): Promise<void>`

**Notes:**

- Only the container inspect prepares the mirror. A container list still only provisions the Docker builder.
- `forgetMovedImages` reads the records before it asks the daemon. Do not swap the two: an image recorded in between would be judged by an old answer.
- `createDockerImageMirror` and `createDockerBuilders` exceed 40 lines as closures over shared state, like the existing factories in this directory.

Diffs show the lines to change with their context. New files are complete. Follow `docs/CODING_GUIDELINES.md`.

- [ ] **Step 1: Write the failing tests and their fakes**

Change `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`:

```diff
@@ -11,6 +11,8 @@ import {
   createDockerBuilders,
   type DockerBuilders,
 } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builders.ts";
+import { parseDockerImageId } from "../../../../src/runtime-security/docker-access/docker-image-id.ts";
+import { parseDockerImageName } from "../../../../src/runtime-security/docker-access/docker-image-name.ts";
 import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
 import { unixSocketPath } from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
 import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";
@@ -155,3 +157,50 @@ test("provisioning the Docker builder fails when the Docker daemon is unavailabl
     /Docker daemon is unavailable/,
   );
 });
+
+test("the Docker image mirror channel closes when the idle Docker builder stops and opens again for the next build", async (t) => {
+  const { daemon, builders } = await createFixture(t);
+  const builder = builders.forAgent(AGENT_ID, emptyObjects());
+  await builder.prepareForBuild();
+  assert.equal(daemon.mirror.openChannels, 1);
+  await eventually(() => daemon.container(BUILDER_NAME)?.running === false, "the idle stop");
+  await eventually(() => daemon.mirror.openChannels === 0, "the channel to close");
+  await builder.prepareForBuild();
+  assert.equal(daemon.mirror.openChannels, 1);
+});
+
+test("the Docker image mirror channel closes when the agent is archived", async (t) => {
+  const { daemon, builders } = await createFixture(t);
+  await builders.forAgent(AGENT_ID, emptyObjects()).prepareForBuild();
+  await builders.forgetAgent(AGENT_ID);
+  await eventually(() => daemon.mirror.openChannels === 0, "the channel to close");
+});
+
+test("the Docker image mirror channel closes when the plugin closes and is not opened again", async (t) => {
+  const { daemon, builders } = await createFixture(t);
+  const builder = builders.forAgent(AGENT_ID, emptyObjects());
+  await builder.prepareForBuild();
+  builders.close();
+  await eventually(() => daemon.mirror.openChannels === 0, "the channel to close");
+  await builder.prepareForBuild();
+  assert.equal(daemon.mirror.channelsOpened, 1);
+});
+
+test("an agent's exec connection postpones the restart for ghcr.io", async (t) => {
+  const { daemon, builders } = await createFixture(t);
+  const objects = emptyObjects();
+  const builder = builders.forAgent(AGENT_ID, objects);
+  await builder.prepareForBuild();
+  const name = parseDockerImageName("ghcr.io/me/app:dev");
+  const id = parseDockerImageId(`sha256:${"1".repeat(64)}`);
+  const containerId = objects.dockerBuilder();
+  assert.ok(name !== null && id !== null && containerId !== null);
+  daemon.addImage(name, id);
+  await objects.recordDockerImage({ name, id });
+  const release = builder.watchExecConnection(containerId);
+  await builder.prepareForBuild();
+  assert.deepEqual([...daemon.mirror.configuredHosts], []);
+  release?.();
+  await builder.prepareForBuild();
+  assert.deepEqual([...daemon.mirror.configuredHosts], ["ghcr.io"]);
+});
```

Create `test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts`:

```ts
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
} from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import {
  createDockerImageMirror,
  type DockerImageMirror,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts";
import { parseDockerImageId } from "../../../../src/runtime-security/docker-access/docker-image-id.ts";
import { parseDockerImageName } from "../../../../src/runtime-security/docker-access/docker-image-name.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";
import {
  daemonClientFor,
  eventually,
  temporaryDirectory,
} from "../docker-daemon-proxy/proxy-test-support.ts";

/** Which images an agent's Docker image mirror serves, and how it is prepared before a build. */

const APP = "docker.io/library/app:dev";
const OLD_COPY = "1".repeat(64);
const NEW_COPY = "2".repeat(64);

interface Fixture {
  readonly daemon: FakeDockerDaemon;
  readonly objects: AgentDockerObjects;
  readonly mirror: DockerImageMirror;
  readonly warnings: string[];
  /** Whether a build of the agent is connected to the Docker builder. */
  buildRunning: boolean;
  prepare(): Promise<void>;
  /** The agent builds `name`: the daemon has it and it is recorded. */
  build(name: string, copyName: string): Promise<void>;
  exports(): number;
  restarts(): number;
}

async function createFixture(t: TestContext): Promise<Fixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "image-mirror-"));
  const client = daemonClientFor(daemon);
  const agentId = agentIdFrom("agent-1");
  const containerId = parseContainerId("b".repeat(64));
  assert.ok(containerId !== null);
  daemon.addContainer("builder", containerId);
  const objects = createAgentDockerObjects(
    {
      agentId,
      containers: [],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
      dockerBuilder: null,
      workspaceDirectoryIdentity: null,
      dockerWorkspaceVolume: null,
      dockerImages: [],
    },
    async () => {},
  );
  const warnings: string[] = [];
  const mirror = createDockerImageMirror({
    agentId,
    objects,
    daemon: async () => client,
    hasOpenConnection: () => fixture.buildRunning,
    logger: { warn: (message) => warnings.push(message) },
  });
  t.after(async () => {
    mirror.close();
    await daemon.close();
  });
  const requestsEndingIn = (pattern: RegExp): number =>
    daemon.received.filter((entry) => pattern.test(entry.path)).length;
  const fixture: Fixture = {
    daemon,
    objects,
    mirror,
    warnings,
    buildRunning: false,
    prepare: () => mirror.prepare(containerId),
    async build(name, copyName) {
      const imageName = parseDockerImageName(name);
      const id = parseDockerImageId(`sha256:${copyName}`);
      assert.ok(imageName !== null && id !== null);
      daemon.addImage(name, id);
      await objects.recordDockerImage({ name: imageName, id });
    },
    exports: () => requestsEndingIn(/^\/images\/get/),
    restarts: () => requestsEndingIn(/\/restart$/),
  };
  return fixture;
}

test("an image the agent built is copied and served", async (t) => {
  const { daemon, build, prepare } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
  assert.deepEqual([...daemon.mirror.copies], [OLD_COPY]);
});

test("a daemon image the agent did not build is not served", async (t) => {
  const { daemon, prepare, exports } = await createFixture(t);
  daemon.addImage(APP, `sha256:${OLD_COPY}`);
  await prepare();
  assert.equal(await daemon.mirror.ask(APP), "not found");
  assert.equal(exports(), 0);
});

test("an app:dev the agent rebuilt is served as its new image", async (t) => {
  const { daemon, build, prepare } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  await daemon.mirror.ask(APP);
  await build(APP, NEW_COPY);
  assert.equal(await daemon.mirror.ask(APP), `ready ${NEW_COPY}`);
});

test("an app:dev that points to an image from elsewhere is not served and no longer the agent's", async (t) => {
  const { daemon, objects, build, prepare } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  daemon.addImage(APP, `sha256:${NEW_COPY}`);
  assert.equal(await daemon.mirror.ask(APP), "not found");
  assert.deepEqual(objects.dockerImages(), []);
});

test("an app:dev removed from the daemon is forgotten before the next build", async (t) => {
  const { daemon, objects, build, prepare } = await createFixture(t);
  await build(APP, OLD_COPY);
  await build("docker.io/library/tool:1", NEW_COPY);
  daemon.removeImage(APP);
  await prepare();
  assert.deepEqual(
    objects.dockerImages().map((image) => image.name),
    ["docker.io/library/tool:1"],
  );
});

test("an app:dev that moves while it is copied is not served", async (t) => {
  const { daemon, build, prepare, exports } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  daemon.holdExports = true;
  const answer = daemon.mirror.ask(APP);
  await eventually(() => exports() === 1, "the export");
  daemon.addImage(APP, `sha256:${NEW_COPY}`);
  daemon.releaseExports();
  assert.equal(await answer, "not found");
});

test("two builds that need app:dev at the same time share one copy", async (t) => {
  const { daemon, build, prepare, exports } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  const answers = await Promise.all([daemon.mirror.ask(APP), daemon.mirror.ask(APP)]);
  assert.deepEqual(answers, [`ready ${OLD_COPY}`, `ready ${OLD_COPY}`]);
  assert.equal(exports(), 1);
});

test("an image that cannot be copied is answered as not found, logged, and copied for the next request", async (t) => {
  const { daemon, build, prepare, warnings } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  daemon.exportStatus = 500;
  assert.equal(await daemon.mirror.ask(APP), "not found");
  assert.match(warnings[0], /could not copy the image docker\.io\/library\/app:dev .*status 500/);
  daemon.exportStatus = 200;
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
});

test("malformed and overlong requests do not stop the mirror from serving app:dev", async (t) => {
  const { daemon, build, prepare, exports } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  daemon.mirror.sendRaw(`no request number\n7\n8 ${"a".repeat(5_000)}\n`);
  assert.equal(await daemon.mirror.ask("../../etc/passwd"), "not found");
  assert.equal(await daemon.mirror.ask("docker.io/library/app:dev;id"), "not found");
  assert.equal(exports(), 0);
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
});

test("a second build reuses the open Docker image mirror channel and a build after it dropped opens a new one", async (t) => {
  const { daemon, prepare } = await createFixture(t);
  await prepare();
  await prepare();
  assert.equal(daemon.mirror.channelsOpened, 1);
  daemon.mirror.dropChannels();
  await eventually(() => daemon.mirror.openChannels === 0, "the channel to drop");
  await new Promise((resolve) => setTimeout(resolve, 20));
  await prepare();
  assert.equal(daemon.mirror.channelsOpened, 2);
});

test("a mirror that does not answer for 5 seconds is given up with a warning", async (t) => {
  const { daemon, prepare, warnings } = await createFixture(t);
  daemon.mirror.silent = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const preparing = prepare();
  while (daemon.mirror.channelsOpened === 0) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5_000);
  await preparing;
  assert.match(
    warnings[0],
    /opening the Docker image mirror channel .* failed \(no answer within 5000 ms\)/,
  );
});

test("the first image on ghcr.io restarts the Docker builder once and is then served", async (t) => {
  const { daemon, build, prepare, restarts } = await createFixture(t);
  await build("ghcr.io/me/app:dev", OLD_COPY);
  await prepare();
  await prepare();
  assert.equal(restarts(), 1);
  assert.deepEqual([...daemon.mirror.configuredHosts], ["ghcr.io"]);
  assert.equal(await daemon.mirror.ask("ghcr.io/me/app:dev"), `ready ${OLD_COPY}`);
});

test("an image on docker.io does not restart the Docker builder", async (t) => {
  const { build, prepare, restarts } = await createFixture(t);
  await build(APP, OLD_COPY);
  await prepare();
  assert.equal(restarts(), 0);
});

test("the restart for ghcr.io waits until no build is running", async (t) => {
  const fixture = await createFixture(t);
  await fixture.build("ghcr.io/me/app:dev", OLD_COPY);
  fixture.buildRunning = true;
  await fixture.prepare();
  assert.equal(fixture.restarts(), 0);
  assert.match(
    fixture.warnings[0],
    /must restart to use images from ghcr\.io, but a build is running/,
  );
  fixture.buildRunning = false;
  await fixture.prepare();
  assert.equal(fixture.restarts(), 1);
});

test("the copy of an image app:dev no longer points to is removed once no build is running", async (t) => {
  const fixture = await createFixture(t);
  const { daemon } = fixture;
  daemon.mirror.copies.add(OLD_COPY).add(NEW_COPY);
  await fixture.build(APP, NEW_COPY);
  fixture.buildRunning = true;
  await fixture.prepare();
  assert.deepEqual([...daemon.mirror.copies], [OLD_COPY, NEW_COPY]);
  fixture.buildRunning = false;
  await fixture.prepare();
  assert.deepEqual([...daemon.mirror.copies], [NEW_COPY]);
});
```

Change `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`:

```diff
@@ -122,3 +122,30 @@ test("an exec stream into the Docker builder keeps it running and its close lets
     "the Docker builder to stop",
   );
 });
+
+test("inspecting the Docker builder makes an image the agent loaded available before the inspect is answered", async (t) => {
+  const fixture = await startFixture(t);
+  fixture.daemon.addImage("docker.io/library/app:dev", `sha256:${"1".repeat(64)}`);
+  fixture.daemon.imageProgress = [{ stream: "Loaded image: app:dev\n" }];
+  await send(fixture, "POST", "/v1.56/images/load", "archive");
+  await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
+  assert.equal(fixture.daemon.mirror.openChannels, 1);
+  assert.equal(
+    await fixture.daemon.mirror.ask("docker.io/library/app:dev"),
+    `ready ${"1".repeat(64)}`,
+  );
+});
+
+test("listing containers opens no Docker image mirror channel", async (t) => {
+  const fixture = await startFixture(t);
+  await send(fixture, "GET", "/v1.56/containers/json?all=1");
+  assert.equal(fixture.daemon.mirror.channelsOpened, 0);
+});
+
+test("a Docker image mirror channel that cannot be opened leaves the inspect of the Docker builder successful", async (t) => {
+  const fixture = await startFixture(t);
+  fixture.daemon.mirror.refusesChannels = true;
+  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
+  assert.equal(reply.status, 200, reply.text);
+  assert.match(fixture.warnings[0], /opening the Docker image mirror channel .* failed/);
+});
```

Change `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts`:

```diff
@@ -127,6 +127,7 @@ export function nonProvisioningDockerBuilderFor(agentId: AgentId): AgentDockerBu
   return {
     name: dockerBuilderNameFor(agentId),
     provision: async () => {},
+    prepareForBuild: async () => {},
     watchExecConnection: () => null,
   };
 }
```

- [ ] **Step 2: Run the tests to see them fail**

```bash
node --test \
  test/runtime-security/docker-access/docker-builder/docker-builders.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts \
  test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts
```

Expected: FAIL. `docker-image-mirror.test.ts` fails with `Cannot find module`, four Docker builder tests fail with `prepareForBuild is not a function`, and two proxy tests fail because no channel is opened. The container list test passes already.

- [ ] **Step 3: Implement**

Change `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`:

```diff
@@ -11,7 +11,7 @@ import { startWithDockerImageMirror } from "./docker-image-mirror-scripts.ts";
 
 /**
  * The Docker builder's container: its fixed security configuration (ADR 0004) and the daemon calls
- * that create, inspect, start, stop, and remove it on the agent's behalf.
+ * that create, inspect, start, restart, stop, and remove it on the agent's behalf.
  */
 
 /** What provisioning needs to know about a Docker builder container. */
@@ -138,6 +138,17 @@ export async function startDockerBuilderContainer(
   }
 }
 
+/** Restarts the running container, which keeps its files and build cache. */
+export async function restartDockerBuilderContainer(
+  daemon: DockerDaemonClient,
+  id: ContainerId,
+): Promise<void> {
+  const answer = await daemon.requestJson("POST", `/containers/${id}/restart`);
+  if (!isOneOf(answer, [204])) {
+    throw daemonFailure("restarting the Docker builder container", answer);
+  }
+}
+
 /** Stops the container; one that is stopped or gone is not an error. */
 export async function stopDockerBuilderContainer(
   daemon: DockerDaemonClient,
```

Change `src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts`:

```diff
@@ -14,6 +14,8 @@ export interface DockerBuilderIdleWatchdog {
    * countdown.
    */
   connectionOpened(agentId: AgentId): () => void;
+  /** Whether an exec connection into the agent's Docker builder is open. */
+  hasOpenConnection(agentId: AgentId): boolean;
   /** Starts the full idle countdown, replacing a running one, unless a connection is open. */
   start(agentId: AgentId): void;
   /** Cancels the agent's countdown and drops everything known about it; used when it is archived. */
@@ -96,6 +98,7 @@ export function createDockerBuilderIdleWatchdog(
         }
       };
     },
+    hasOpenConnection: (agentId) => (activity.get(agentId)?.openConnections ?? 0) > 0,
     start(agentId) {
       const current = activityOf(agentId);
       if (current.openConnections === 0) startCountdown(agentId, current);
```

Change `src/runtime-security/docker-access/docker-builder/docker-builders.ts`:

```diff
@@ -16,10 +16,11 @@ import {
   createDockerBuilderProvisioner,
   type DockerBuilderProvisioner,
 } from "./docker-builder-provisioner.ts";
+import { createDockerImageMirror, type DockerImageMirror } from "./docker-image-mirror.ts";
 
 /**
- * The plugin-wide Docker builders: composes the pinned image, each agent's provisioning, and the
- * idle watchdog, and gives each agent's Docker daemon proxy its view of its own Docker builder.
+ * The plugin-wide Docker builders: composes the pinned image, each agent's provisioning and Docker
+ * image mirror, and the idle watchdog, and gives each agent's Docker daemon proxy its view of its own Docker builder.
  */
 
 /** One agent's Docker builder as its Docker daemon proxy sees it. */
@@ -31,6 +32,11 @@ export interface AgentDockerBuilder {
    * agent was forgotten, or the plugin is closed. Rejects with the reason when it cannot.
    */
   provision(): Promise<void>;
+  /**
+   * Provisions the Docker builder and prepares its Docker image mirror, so that a build that
+   * connects next can use the agent's own images as bases. Rejects only when provisioning does.
+   */
+  prepareForBuild(): Promise<void>;
   /**
    * Counts an exec connection into `containerId` as Docker builder activity when it is the
    * agent's recorded Docker builder; returns the function to call when the connection closes, or
@@ -55,14 +61,14 @@ export interface DockerBuilders {
    */
   startIdleWatchdog(agentId: AgentId, objects: AgentDockerObjects): Promise<void>;
   /**
-   * Forgets an archived agent: stops its idle watchdog, so no countdown runs for it again, and
-   * resolves once any provisioning in progress has finished, so the caller sees every container
-   * that provisioning recorded.
+   * Forgets an archived agent: closes its Docker image mirror channel, stops its idle watchdog, so no
+   * countdown runs for it again, and resolves once any provisioning in progress has finished, so the
+   * caller sees every container that provisioning recorded.
    */
   forgetAgent(agentId: AgentId): Promise<void>;
   /**
-   * Cancels every idle countdown and prevents a later provisioning from starting another; running
-   * Docker builders are left running.
+   * Closes every Docker image mirror channel, cancels every idle countdown, and prevents a later
+   * provisioning from starting another; running Docker builders are left running.
    */
   close(): void;
 }
@@ -81,6 +87,7 @@ export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBu
   const image = createDockerBuilderImage();
   const objectsByAgent = new Map<AgentId, AgentDockerObjects>();
   const provisioners = new Map<AgentId, DockerBuilderProvisioner>();
+  const mirrors = new Map<AgentId, DockerImageMirror>();
   const stopsInFlight = new Map<AgentId, Promise<void>>();
   let closed = false;
 
@@ -105,6 +112,7 @@ export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBu
   }
 
   async function stopDockerBuilder(agentId: AgentId): Promise<void> {
+    mirrors.get(agentId)?.closeChannel();
     const id = objectsByAgent.get(agentId)?.dockerBuilder() ?? null;
     const stopping =
       id === null
@@ -123,6 +131,11 @@ export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBu
     return {
       name: dockerBuilderNameFor(agentId),
       provision: () => provisionAgentDockerBuilder(agentId, objects, provisioner),
+      async prepareForBuild() {
+        await provisionAgentDockerBuilder(agentId, objects, provisioner);
+        const id = objects.dockerBuilder();
+        if (id !== null) await mirrors.get(agentId)?.prepare(id);
+      },
       watchExecConnection: (containerId) =>
         objects.dockerBuilder() === containerId ? idleWatchdog.connectionOpened(agentId) : null,
     };
@@ -135,6 +148,13 @@ export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBu
     objectsByAgent.set(agentId, objects);
     const provisioner = createDockerBuilderProvisioner({ agentId, objects, daemon, image });
     provisioners.set(agentId, provisioner);
+    mirrors.get(agentId)?.close();
+    const hasOpenConnection = (): boolean => idleWatchdog.hasOpenConnection(agentId);
+    const { logger } = deps;
+    mirrors.set(
+      agentId,
+      createDockerImageMirror({ agentId, objects, daemon, hasOpenConnection, logger }),
+    );
     return provisioner;
   }
 
@@ -176,6 +196,8 @@ export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBu
     const provisioner = provisioners.get(agentId);
     objectsByAgent.delete(agentId);
     provisioners.delete(agentId);
+    mirrors.get(agentId)?.close();
+    mirrors.delete(agentId);
     idleWatchdog.stop(agentId);
     await provisioner?.settled();
     idleWatchdog.stop(agentId);
@@ -183,6 +205,7 @@ export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBu
 
   function close(): void {
     closed = true;
+    for (const mirror of mirrors.values()) mirror.close();
     idleWatchdog.close();
   }
 }
```

Create `src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts`:

```ts
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerImageId } from "../docker-image-id.ts";
import { parseDockerImageName, type DockerImageName } from "../docker-image-name.ts";
import type { ContainerId } from "../docker-object-id.ts";
import { openDockerBuilderExec, type DockerBuilderExec } from "./docker-builder-exec.ts";
import { copyNameOf, mirrorChannelCommand } from "./docker-image-mirror-scripts.ts";

/**
 * The Docker image mirror channel: the exec over which a Docker image mirror asks the plugin for
 * images. The mirror sends `<request number> <image name>` and gets `<request number> ready <copy name>` or
 * `<request number> not found`.
 */

/** An open Docker image mirror channel. */
export interface DockerImageMirrorChannel {
  isOpen(): boolean;
  close(): void;
}

/** Makes the image available to the mirror and returns its ID, or `null` for none. Never rejects. */
export type DockerImageProvider = (name: DockerImageName) => Promise<DockerImageId | null>;

const CHANNEL_OPENING_TIMEOUT_MS = 5_000;
const REQUEST_PATTERN = /^(\d{1,10}) (\S+)$/;

/**
 * Opens the channel and answers its requests until it closes. Rejects with the reason when the mirror
 * does not answer within 5 seconds.
 */
export async function openDockerImageMirrorChannel(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  provideImage: DockerImageProvider,
): Promise<DockerImageMirrorChannel> {
  const exec = await openChannelExec(daemon, containerId);
  let open = true;
  const ended = (): void => {
    open = false;
    exec.close();
  };
  // The reason a channel ends does not matter: the next build opens a new one.
  answerRequests(exec, provideImage).then(ended, ended);
  return { isOpen: () => open, close: ended };
}

async function openChannelExec(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
): Promise<DockerBuilderExec> {
  const opening = new AbortController();
  const timer = setTimeout(
    () => opening.abort(new Error(`no answer within ${CHANNEL_OPENING_TIMEOUT_MS} ms`)),
    CHANNEL_OPENING_TIMEOUT_MS,
  );
  try {
    const command = mirrorChannelCommand();
    const exec = await openDockerBuilderExec(daemon, containerId, command, opening.signal);
    if ((await exec.nextLine()) === "open") return exec;
    exec.close();
    throw new Error("the Docker image mirror sent an unexpected answer");
  } finally {
    clearTimeout(timer);
  }
}

async function answerRequests(
  exec: DockerBuilderExec,
  provideImage: DockerImageProvider,
): Promise<void> {
  for (;;) {
    const line = await exec.lines.next();
    if (line.done === true) return;
    const [, request, text] = REQUEST_PATTERN.exec(line.value) ?? [];
    if (request === undefined) continue;
    const name = parseDockerImageName(text);
    // Not awaited: a slow copy must not delay the answer to another build.
    void (name === null ? Promise.resolve(null) : provideImage(name)).then((id) => {
      const answer = id === null ? "not found" : `ready ${copyNameOf(id)}`;
      if (exec.input.writable) exec.input.write(`${request} ${answer}\n`);
    });
  }
}
```

Create `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts`:

```ts
import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import type { PluginLogger } from "../../plugin-logger.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerImageId } from "../docker-image-id.ts";
import { lookUpDockerImageId, lookUpDockerImageIds } from "../docker-image-lookup.ts";
import {
  DOCKER_HUB_HOST,
  dockerRegistryHostOf,
  type DockerImageName,
  type DockerRegistryHost,
} from "../docker-image-name.ts";
import type { ContainerId } from "../docker-object-id.ts";
import { restartDockerBuilderContainer } from "./docker-builder-container.ts";
import { runInDockerBuilder } from "./docker-builder-exec.ts";
import { copyDockerImage } from "./docker-image-copy.ts";
import {
  openDockerImageMirrorChannel,
  type DockerImageMirrorChannel,
} from "./docker-image-mirror-channel.ts";
import {
  listDockerRegistryHostsCommand,
  removeOtherCopiesCommand,
} from "./docker-image-mirror-scripts.ts";

/**
 * The plugin's side of one agent's Docker image mirror: prepares the mirror before a build and
 * provides the Agent Docker images it asks for.
 */

/** One agent's Docker image mirror. */
export interface DockerImageMirror {
  /**
   * Prepares the mirror in the running Docker builder for a build: forgets images whose names moved,
   * lists new Docker registry hosts, removes outdated copies, and opens the Docker image mirror
   * channel. Concurrent calls share one preparation. Never rejects: a failed step is reported, and a
   * build that needs it does not find its local base.
   */
  prepare(containerId: ContainerId): Promise<void>;
  /** Closes the Docker image mirror channel, because the Docker builder is about to stop. */
  closeChannel(): void;
  /** Closes the Docker image mirror channel for good: later preparations do nothing. */
  close(): void;
}

/** What one agent's Docker image mirror needs. */
export interface DockerImageMirrorDependencies {
  readonly agentId: AgentId;
  readonly objects: AgentDockerObjects;
  readonly daemon: () => Promise<DockerDaemonClient>;
  /** Whether an exec connection of the agent into its Docker builder is open: a build may be running. */
  readonly hasOpenConnection: () => boolean;
  readonly logger: PluginLogger;
}

const COPY_TIMEOUT_MS = 10 * 60_000;
const COMMAND_TIMEOUT_MS = 5_000;

/** Creates the plugin's side of one agent's Docker image mirror. */
export function createDockerImageMirror(deps: DockerImageMirrorDependencies): DockerImageMirror {
  const { objects } = deps;
  const copies = new Map<string, Promise<void>>();
  let channel: DockerImageMirrorChannel | null = null;
  let preparing: Promise<void> | null = null;
  let closed = false;
  /** The last completed removal of copies, so an unchanged set of images starts no command. */
  let keptCopies: string | null = null;

  return {
    prepare(containerId) {
      preparing ??= prepare(containerId).finally(() => {
        preparing = null;
      });
      return preparing;
    },
    closeChannel,
    close() {
      closed = true;
      closeChannel();
    },
  };

  function closeChannel(): void {
    channel?.close();
    channel = null;
  }

  async function prepare(containerId: ContainerId): Promise<void> {
    await attempt("checking the agent's images", () => forgetMovedImages());
    await attempt("listing Docker registry hosts", () => listDockerRegistryHosts(containerId));
    await attempt("removing outdated image copies", () => removeOutdatedCopies(containerId));
    await attempt("opening the Docker image mirror channel", () => openChannel(containerId));
  }

  async function attempt(step: string, run: () => Promise<void>): Promise<void> {
    if (closed) return;
    try {
      await run();
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: ${step} for agent "${deps.agentId}" failed (${describeError(error)}); builds may not find the agent's own images`,
      );
    }
  }

  async function forgetMovedImages(): Promise<void> {
    // Read before the daemon is asked, so an image recorded meanwhile is not judged by an old answer.
    const recorded = objects.dockerImages();
    if (recorded.length === 0) return;
    const current = await lookUpDockerImageIds(await deps.daemon());
    for (const image of recorded) {
      if (current.get(image.name) !== image.id) await objects.forgetDockerImage(image);
    }
  }

  /** Restarts the Docker builder when BuildKit does not know a host yet and no build can be running. */
  async function listDockerRegistryHosts(containerId: ContainerId): Promise<void> {
    const hosts = dockerRegistryHostsOf(objects);
    if (hosts.length === 0) return;
    const daemon = await deps.daemon();
    const result = await runCommand(daemon, containerId, listDockerRegistryHostsCommand(hosts));
    if (result === "configured") return;
    if (result !== "restart") throw new Error("the Docker builder sent an unexpected answer");
    if (deps.hasOpenConnection()) {
      throw new Error(
        `the Docker builder must restart to use images from ${hosts.join(", ")}, but a build is running`,
      );
    }
    closeChannel();
    await restartDockerBuilderContainer(daemon, containerId);
  }

  async function removeOutdatedCopies(containerId: ContainerId): Promise<void> {
    const ids = [...new Set(objects.dockerImages().map((image) => image.id))].sort();
    const wanted = [containerId, ...ids].join(" ");
    if (wanted === keptCopies || deps.hasOpenConnection()) return;
    const command = removeOtherCopiesCommand(ids);
    const result = await runCommand(await deps.daemon(), containerId, command);
    if (result !== "removed") throw new Error("the Docker builder sent an unexpected answer");
    keptCopies = wanted;
  }

  async function openChannel(containerId: ContainerId): Promise<void> {
    if (channel?.isOpen() === true) return;
    const opened = await openDockerImageMirrorChannel(await deps.daemon(), containerId, (name) =>
      provideImage(containerId, name),
    );
    if (closed) opened.close();
    else channel = opened;
  }

  /** Copies the image when it is an Agent Docker image whose name still points to it. */
  async function provideImage(
    containerId: ContainerId,
    name: DockerImageName,
  ): Promise<DockerImageId | null> {
    const image = objects.dockerImage(name);
    if (image === null) return null;
    try {
      const daemon = await deps.daemon();
      if ((await lookUpDockerImageId(daemon, name)) === image.id) {
        await copyOnce(daemon, containerId, image.id);
        if ((await lookUpDockerImageId(daemon, name)) === image.id) return image.id;
      }
      await objects.forgetDockerImage(image);
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: could not copy the image ${name} into the Docker builder of agent "${deps.agentId}" (${describeError(error)}); the build looks for it in its registry`,
      );
    }
    return null;
  }

  function copyOnce(
    daemon: DockerDaemonClient,
    containerId: ContainerId,
    id: DockerImageId,
  ): Promise<void> {
    const key = `${containerId} ${id}`;
    let copy = copies.get(key);
    if (copy === undefined) {
      const signal = AbortSignal.timeout(COPY_TIMEOUT_MS);
      copy = copyDockerImage(daemon, containerId, id, signal).finally(() => copies.delete(key));
      copies.set(key, copy);
    }
    return copy;
  }
}

/** The Docker registry hosts of the agent's images, without `docker.io`, which is always listed. */
function dockerRegistryHostsOf(objects: AgentDockerObjects): readonly DockerRegistryHost[] {
  const hosts = new Set(objects.dockerImages().map((image) => dockerRegistryHostOf(image.name)));
  hosts.delete(DOCKER_HUB_HOST);
  return [...hosts].sort();
}

function runCommand(
  daemon: DockerDaemonClient,
  containerId: ContainerId,
  command: readonly string[],
): Promise<string> {
  const signal = AbortSignal.timeout(COMMAND_TIMEOUT_MS);
  return runInDockerBuilder(daemon, containerId, command, signal);
}
```

Change `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`:

```diff
@@ -11,7 +11,8 @@ import type { ProxyErrorReply } from "./proxy-error-reply.ts";
 
 /**
  * buildx always inspects the Docker builder's container before connecting and retries while it
- * is missing or stopped, so the inspect is the moment to create or start it. A container list
+ * is missing or stopped, so the inspect is the moment to create or start it and to prepare its
+ * Docker image mirror. A container list
  * is the other moment an agent looks for its Docker builder (`docker ps`), so it provisions
  * too; before provisioning the container does not exist and a list legitimately shows nothing.
  *
@@ -27,7 +28,8 @@ export async function provisionDockerBuilderOnInspectOrList(
 ): Promise<ProxyErrorReply | null> {
   if (!isProvisioningTrigger(matched, context)) return null;
   try {
-    await context.dockerBuilder.provision();
+    if (isContainerInspect(matched)) await context.dockerBuilder.prepareForBuild();
+    else await context.dockerBuilder.provision();
     return null;
   } catch (error) {
     const message = preparationFailureMessage(error);
```

Change `src/runtime-security/docker-access/docker-image-lookup.ts`:

```diff
@@ -3,10 +3,10 @@ import { isNotFound, isOk } from "./docker-daemon-answer.ts";
 import type { DockerDaemonClient } from "./docker-daemon-client.ts";
 import { daemonFailure } from "./docker-daemon-failure.ts";
 import { parseDockerImageId, type DockerImageId } from "./docker-image-id.ts";
-import type { DockerImageName } from "./docker-image-name.ts";
+import { parseDockerImageName, type DockerImageName } from "./docker-image-name.ts";
 
 /**
- * Looks up which image a name points to in the daemon.
+ * Looks up which images names point to in the daemon.
  */
 
 /** The image the name points to now, or `null` when the daemon has no such name. */
@@ -21,3 +21,23 @@ export async function lookUpDockerImageId(
   if (id === null) throw daemonFailure(`inspecting the image ${name}`, answer);
   return id;
 }
+
+/** Every image name in the daemon with the image it points to now. */
+export async function lookUpDockerImageIds(
+  daemon: DockerDaemonClient,
+): Promise<ReadonlyMap<DockerImageName, DockerImageId>> {
+  const answer = await daemon.requestJson("GET", "/images/json");
+  if (!isOk(answer) || !Array.isArray(answer.json)) throw daemonFailure("listing images", answer);
+  const ids = new Map<DockerImageName, DockerImageId>();
+  for (const row of answer.json as readonly unknown[]) {
+    if (!isJsonObject(row)) continue;
+    const id = parseDockerImageId(row["Id"]);
+    const tags = row["RepoTags"];
+    if (id === null || !Array.isArray(tags)) continue;
+    for (const tag of tags) {
+      const name = parseDockerImageName(tag);
+      if (name !== null) ids.set(name, id);
+    }
+  }
+  return ids;
+}
```

- [ ] **Step 4: Run the tests and the checks**

Run the command of Step 2 again. Expected: PASS.

Run these three together; they do not depend on each other:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
```

Expected: all pass. Fix formatting with `pnpm run format`.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/docker-access/docker-builder/docker-builder-container.ts \
  src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts \
  src/runtime-security/docker-access/docker-builder/docker-builders.ts \
  src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts \
  src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts \
  src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts \
  src/runtime-security/docker-access/docker-image-lookup.ts \
  test/runtime-security/docker-access/docker-builder/docker-builders.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts \
  test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts \
  test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts
git commit -m "feat: serve an agent's images as build bases (#52)"
```
