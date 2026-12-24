# Task 3: Start Docker builders with a Docker image mirror

**Objective:** Start every Docker builder with a script that runs the Docker image mirror before BuildKit, and replace Docker builders that start differently.

**Dependencies:** Task 1.

**Files:**

- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts`
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts`
- Modify: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`
- Modify: `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`

**Interfaces:**

- Consumes: `DockerImageId` and `DockerRegistryHost` from Task 1.
- Produces:
  - `docker-image-mirror-scripts.ts`: `startWithDockerImageMirror(buildkitCommand: string): string`; `mirrorChannelCommand()`, `storeCopyCommand(id: DockerImageId)`, `removeOtherCopiesCommand(ids: readonly DockerImageId[])`, `listDockerRegistryHostsCommand(hosts: readonly DockerRegistryHost[])`, each returning `readonly string[]`; `copyNameOf(id: DockerImageId): string`
  - `docker-builder-container.ts`: `DOCKER_BUILDER_START_COMMAND: readonly string[]`; `isCurrentDockerBuilder(state: DockerBuilderContainerState): boolean`; `DockerBuilderContainerState.startCommand: readonly string[]`
  - `FakeDockerDaemon.addContainer` options `entrypoint` and `command`

**Notes:**

- The scripts run with the pinned image's busybox `sh` and `nc`, as uid 1000. Copy them exactly: they were run against real BuildKit on both daemon image stores (see the plan's evidence).
- In the template literals, `\\r` and `\${` are escapes for the shell's `\r` and `${`. `${MIRROR_DIRECTORY}` and `${RUN_DIRECTORY}` are TypeScript substitutions.
- `/dev/shm` is a fresh tmpfs at every container start. The `ready` marker there makes the plugin's commands wait until the start command has written the scripts.
- `docker-image-mirror-scripts.ts` is about 250 lines because it holds the scripts. Keep them together: they share the same directories and file names.

Diffs show the lines to change with their context. New files are complete. Follow `docs/CODING_GUIDELINES.md`.

- [ ] **Step 1: Write the failing tests and their fakes**

Change `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`:

```diff
@@ -2,6 +2,7 @@ import assert from "node:assert/strict";
 import test, { type TestContext } from "node:test";
 import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
 import {
+  DOCKER_BUILDER_START_COMMAND,
   createDockerBuilderContainer,
   findDockerBuilderContainerByName,
   inspectDockerBuilderContainer,
@@ -36,14 +37,15 @@ async function createBuilder(client: DockerDaemonClient): Promise<ContainerId> {
   return creation.id;
 }
 
-test("the Docker builder container is created under the agent's Docker builder name as rootless BuildKit with only seccomp and apparmor unconfined widened", async (t) => {
+test("the Docker builder container is created under the agent's Docker builder name as rootless BuildKit behind its Docker image mirror with only seccomp and apparmor unconfined widened", async (t) => {
   const { daemon, client } = await startDaemon(t);
   const id = await createBuilder(client);
   const created = daemon.received.find((entry) => entry.path.startsWith("/containers/create"));
   assert.equal(created?.path, `/containers/create?name=${BUILDER_NAME}`);
   assert.deepEqual(JSON.parse(created?.body ?? ""), {
     Image: DOCKER_BUILDER_IMAGE,
-    Cmd: ["--oci-worker-no-process-sandbox"],
+    Entrypoint: ["sh", "-c"],
+    Cmd: [DOCKER_BUILDER_START_COMMAND[2]],
     Labels: { "nono-paseo.agent": "agent-1" },
     HostConfig: { SecurityOpt: ["seccomp=unconfined", "apparmor=unconfined"] },
   });
@@ -64,7 +66,7 @@ test("finding the agent's Docker builder by name returns the container the plugi
   assert.equal(await findDockerBuilderContainerByName(client, AGENT_ID), id);
 });
 
-test("inspecting a Docker builder container reports its image, security options, and whether it runs", async (t) => {
+test("inspecting a Docker builder container reports its image, security options, start command, and whether it runs", async (t) => {
   const { daemon, client } = await startDaemon(t);
   const id = parseContainerId("b".repeat(64));
   assert.ok(id !== null);
@@ -72,11 +74,14 @@ test("inspecting a Docker builder container reports its image, security options,
     image: DOCKER_BUILDER_IMAGE,
     running: false,
     securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
+    entrypoint: ["sh", "-c"],
+    command: ["buildkitd"],
   });
   assert.deepEqual(await inspectDockerBuilderContainer(client, id), {
     image: DOCKER_BUILDER_IMAGE,
     running: false,
     securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
+    startCommand: ["sh", "-c", "buildkitd"],
   });
 });
 
```

Change `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`:

```diff
@@ -5,6 +5,7 @@ import {
   createAgentDockerObjects,
   type AgentDockerObjects,
 } from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
+import { DOCKER_BUILDER_START_COMMAND } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-container.ts";
 import { createDockerBuilderProvisioner } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts";
 import {
   DOCKER_BUILDER_IMAGE,
@@ -24,6 +25,15 @@ import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/prox
 const AGENT_ID = agentIdFrom("agent-1");
 const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);
 
+/** How the daemon describes a Docker builder this plugin version created. */
+const CURRENT_BUILDER = {
+  image: DOCKER_BUILDER_IMAGE,
+  labels: { [OWNER_LABEL]: AGENT_ID },
+  securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
+  entrypoint: DOCKER_BUILDER_START_COMMAND.slice(0, 2),
+  command: DOCKER_BUILDER_START_COMMAND.slice(2),
+};
+
 interface Fixture {
   readonly daemon: FakeDockerDaemon;
   readonly objects: AgentDockerObjects;
@@ -87,11 +97,7 @@ test("the first build of an agent pulls the pinned image, then creates, records,
 test("a stopped recorded Docker builder is started again and no second one is created", async (t) => {
   const { daemon, objects, provision } = await createFixture(t);
   const id = containerIdOf("b");
-  daemon.addContainer(BUILDER_NAME, id, {
-    image: DOCKER_BUILDER_IMAGE,
-    running: false,
-    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
-  });
+  daemon.addContainer(BUILDER_NAME, id, { ...CURRENT_BUILDER, running: false });
   await objects.recordDockerBuilder(id);
   await provision();
   assert.equal(creations(daemon), 0);
@@ -101,11 +107,7 @@ test("a stopped recorded Docker builder is started again and no second one is cr
 test("a recorded Docker builder that is running is left alone", async (t) => {
   const { daemon, objects, provision } = await createFixture(t);
   const id = containerIdOf("b");
-  daemon.addContainer(BUILDER_NAME, id, {
-    image: DOCKER_BUILDER_IMAGE,
-    running: true,
-    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
-  });
+  daemon.addContainer(BUILDER_NAME, id, { ...CURRENT_BUILDER, running: true });
   await objects.recordDockerBuilder(id);
   await provision();
   assert.equal(creations(daemon), 0);
@@ -142,6 +144,27 @@ test("a recorded Docker builder created without apparmor unconfined is replaced
   assert.equal(objects.dockerBuilder(), builder?.id);
 });
 
+for (const recorded of [true, false]) {
+  test(`${recorded ? "a recorded" : "an unrecorded"} Docker builder that starts BuildKit without the Docker image mirror is replaced by one that starts the mirror`, async (t) => {
+    const { daemon, objects, provision } = await createFixture(t);
+    const old = containerIdOf("b");
+    daemon.addContainer(BUILDER_NAME, old, {
+      ...CURRENT_BUILDER,
+      running: true,
+      entrypoint: ["rootlesskit", "buildkitd"],
+      command: ["--oci-worker-no-process-sandbox"],
+    });
+    if (recorded) await objects.recordDockerBuilder(old);
+    await provision();
+    assert.equal(daemon.container(old), undefined);
+    const builder = daemon.container(BUILDER_NAME);
+    assert.deepEqual(builder?.command, DOCKER_BUILDER_START_COMMAND.slice(2));
+    assert.equal(builder?.running, true);
+    assert.deepEqual(objects.containers(), [builder?.id]);
+    assert.equal(objects.dockerBuilder(), builder?.id);
+  });
+}
+
 test("a recorded Docker builder the daemon no longer has is created again", async (t) => {
   const { daemon, objects, provision } = await createFixture(t);
   const gone = containerIdOf("b");
@@ -170,12 +193,7 @@ test("a build after a failed Docker builder creation tries again", async (t) =>
 test("an unrecorded Docker builder holding its name is adopted, recorded, and started", async (t) => {
   const { daemon, objects, provision } = await createFixture(t);
   const id = containerIdOf("b");
-  daemon.addContainer(BUILDER_NAME, id, {
-    image: DOCKER_BUILDER_IMAGE,
-    running: false,
-    labels: { [OWNER_LABEL]: AGENT_ID },
-    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
-  });
+  daemon.addContainer(BUILDER_NAME, id, { ...CURRENT_BUILDER, running: false });
   await provision();
   assert.equal(daemon.container(BUILDER_NAME)?.id, id);
   assert.equal(objects.dockerBuilder(), id);
```

Change `test/runtime-security/docker-access/fake-docker-daemon.ts`:

```diff
@@ -30,6 +30,8 @@ export interface FakeContainerView {
   readonly image: string;
   readonly running: boolean;
   readonly securityOpt: readonly string[];
+  readonly entrypoint: readonly string[];
+  readonly command: readonly string[];
 }
 
 /** A fake volume as tests observe it. */
@@ -100,7 +102,7 @@ export interface FakeDockerDaemon {
   failLookup(path: string, status: number, body: unknown): void;
   /**
    * Adds a container; it runs unless `running` is false, its image defaults to `alpine`, and its
-   * labels and security options default to empty.
+   * labels, security options, entrypoint, and command default to empty.
    */
   addContainer(
     name: string,
@@ -110,6 +112,8 @@ export interface FakeDockerDaemon {
       readonly running?: boolean;
       readonly labels?: Readonly<Record<string, string>>;
       readonly securityOpt?: readonly string[];
+      readonly entrypoint?: readonly string[];
+      readonly command?: readonly string[];
       readonly mounts?: readonly Record<string, unknown>[];
       readonly inheritedMounts?: readonly Record<string, unknown>[];
     },
@@ -160,6 +164,8 @@ interface FakeContainer {
   running: boolean;
   labels: Record<string, string>;
   securityOpt: string[];
+  entrypoint: string[];
+  command: string[];
   mounts: Record<string, unknown>[];
   inheritedMounts: Record<string, unknown>[];
 }
@@ -258,6 +264,8 @@ export async function startFakeDockerDaemon(directory: string): Promise<FakeDock
         running: options.running ?? true,
         labels: { ...options.labels },
         securityOpt: [...(options.securityOpt ?? [])],
+        entrypoint: [...(options.entrypoint ?? [])],
+        command: [...(options.command ?? [])],
         mounts: [...(options.mounts ?? [])],
         inheritedMounts: [...(options.inheritedMounts ?? [])],
       };
@@ -402,7 +410,12 @@ function answer(
         : reply(res, 200, {
             Id: container.id,
             Name: `/${container.name}`,
-            Config: { Image: container.image, Labels: container.labels },
+            Config: {
+              Image: container.image,
+              Labels: container.labels,
+              Entrypoint: container.entrypoint,
+              Cmd: container.command,
+            },
             State: { Running: container.running, Error: daemon.stateError },
             HostConfig: {
               SecurityOpt: container.securityOpt,
@@ -502,6 +515,8 @@ function createContainer(
       running: false,
       labels: labelsFrom(request),
       securityOpt: securityOptFrom(request),
+      entrypoint: stringsFrom(request["Entrypoint"]),
+      command: stringsFrom(request["Cmd"]),
       mounts: mountsFrom(request),
     });
     if (daemon.createReply !== null) return replyCreateOverride(daemon.createReply, res);
@@ -622,9 +637,12 @@ function labelsFrom(request: Record<string, unknown>): Record<string, string> {
 function securityOptFrom(request: Record<string, unknown>): string[] {
   const hostConfig = request["HostConfig"];
   if (typeof hostConfig !== "object" || hostConfig === null || Array.isArray(hostConfig)) return [];
-  const securityOpt = (hostConfig as Record<string, unknown>)["SecurityOpt"];
-  return Array.isArray(securityOpt)
-    ? securityOpt.filter((entry): entry is string => typeof entry === "string")
+  return stringsFrom((hostConfig as Record<string, unknown>)["SecurityOpt"]);
+}
+
+function stringsFrom(value: unknown): string[] {
+  return Array.isArray(value)
+    ? value.filter((entry): entry is string => typeof entry === "string")
     : [];
 }
 
```

- [ ] **Step 2: Run the tests to see them fail**

```bash
node --test \
  test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts
```

Expected: FAIL. Both test files fail to load, because `docker-builder-container.ts` has no export named `DOCKER_BUILDER_START_COMMAND`.

- [ ] **Step 3: Implement**

Change `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`:

```diff
@@ -7,6 +7,7 @@ import { parseContainerId, type ContainerId } from "../docker-object-id.ts";
 import { OWNER_LABEL } from "../request-policy/owner-label.ts";
 import { DOCKER_BUILDER_IMAGE } from "./docker-builder-image.ts";
 import { dockerBuilderNameFor } from "./docker-builder-name.ts";
+import { startWithDockerImageMirror } from "./docker-image-mirror-scripts.ts";
 
 /**
  * The Docker builder's container: its fixed security configuration (ADR 0004) and the daemon calls
@@ -20,6 +21,8 @@ export interface DockerBuilderContainerState {
   readonly running: boolean;
   /** The container's `HostConfig.SecurityOpt` entries; empty when the daemon reports none. */
   readonly securityOpt: readonly string[];
+  /** The container's entrypoint followed by its command. */
+  readonly startCommand: readonly string[];
 }
 
 /**
@@ -39,14 +42,33 @@ export const DOCKER_BUILDER_SECURITY_OPTS: readonly string[] = [
   "apparmor=unconfined",
 ];
 
-/** Whether the options are exactly the Docker builder's widened security options. */
-export function isDockerBuilderSecurityOpt(options: readonly string[]): boolean {
+/**
+ * What a Docker builder container runs: the Docker image mirror and then rootless BuildKit without
+ * its process sandbox.
+ */
+export const DOCKER_BUILDER_START_COMMAND: readonly string[] = [
+  "sh",
+  "-c",
+  startWithDockerImageMirror("rootlesskit buildkitd --oci-worker-no-process-sandbox"),
+];
+
+/**
+ * Whether the container is what the plugin creates today: the pinned image, the widened security
+ * options, and the current start command. Any other Docker builder is out of date and is replaced.
+ */
+export function isCurrentDockerBuilder(state: DockerBuilderContainerState): boolean {
   return (
-    options.length === DOCKER_BUILDER_SECURITY_OPTS.length &&
-    options.every((option, index) => option === DOCKER_BUILDER_SECURITY_OPTS[index])
+    state.image === DOCKER_BUILDER_IMAGE &&
+    isDockerBuilderSecurityOpt(state.securityOpt) &&
+    isSameList(state.startCommand, DOCKER_BUILDER_START_COMMAND)
   );
 }
 
+/** Whether the options are exactly the Docker builder's widened security options. */
+export function isDockerBuilderSecurityOpt(options: readonly string[]): boolean {
+  return isSameList(options, DOCKER_BUILDER_SECURITY_OPTS);
+}
+
 /**
  * Creates the agent's Docker builder container, stopped, and returns `created` with its ID.
  * Returns `name-conflict` when the Docker builder name is already in use (the daemon's 409) and
@@ -71,7 +93,7 @@ export async function createDockerBuilderContainer(
   return { kind: "created", id };
 }
 
-/** Reads the container's image, security options, and running state; `null` when it is missing. */
+/** Reads the container's image, security options, start command, and running state; `null` when it is missing. */
 export async function inspectDockerBuilderContainer(
   daemon: DockerDaemonClient,
   id: ContainerId,
@@ -92,7 +114,7 @@ export async function inspectDockerBuilderContainer(
  * the agent's ID, the image the pinned Docker builder image, and `HostConfig.SecurityOpt` exactly
  * `["seccomp=unconfined", "apparmor=unconfined"]`. The Docker request policy fixes the owner label
  * to the agent and refuses those security options, so only the plugin can create a container that
- * matches.
+ * matches. The container may still be out of date, because an earlier plugin version created it.
  */
 export async function findDockerBuilderContainerByName(
   daemon: DockerDaemonClient,
@@ -139,8 +161,7 @@ export async function removeDockerBuilderContainer(
 }
 
 /**
- * The container create body of an agent's Docker builder: rootless BuildKit without its process
- * sandbox, `seccomp=unconfined` and `apparmor=unconfined` as the only widened options (rootless
+ * The container create body of an agent's Docker builder: its start command, `seccomp=unconfined` and `apparmor=unconfined` as the only widened options (rootless
  * BuildKit needs a user namespace, which Docker's default seccomp profile and Ubuntu's AppArmor
  * user-namespace restriction block), and nothing else added — no capabilities, host mounts,
  * devices, restart policy, or non-default network. Only the plugin sends this; the Docker request
@@ -149,7 +170,8 @@ export async function removeDockerBuilderContainer(
 function dockerBuilderContainerBody(agentId: AgentId): Readonly<Record<string, unknown>> {
   return {
     Image: DOCKER_BUILDER_IMAGE,
-    Cmd: ["--oci-worker-no-process-sandbox"],
+    Entrypoint: DOCKER_BUILDER_START_COMMAND.slice(0, 2),
+    Cmd: DOCKER_BUILDER_START_COMMAND.slice(2),
     Labels: { [OWNER_LABEL]: agentId },
     HostConfig: { SecurityOpt: [...DOCKER_BUILDER_SECURITY_OPTS] },
   };
@@ -163,7 +185,12 @@ function readState(json: unknown): DockerBuilderContainerState | null {
   const image = parseDockerImageReference(config["Image"]);
   const running = state["Running"];
   return image !== null && typeof running === "boolean"
-    ? { image, running, securityOpt: securityOptOf(json) }
+    ? {
+        image,
+        running,
+        securityOpt: securityOptOf(json),
+        startCommand: [...stringsOf(config["Entrypoint"]), ...stringsOf(config["Cmd"])],
+      }
     : null;
 }
 
@@ -183,12 +210,19 @@ function readBuilderId(json: unknown, agentId: AgentId): ContainerId | null {
 function securityOptOf(json: Record<string, unknown>): string[] {
   const hostConfig = json["HostConfig"];
   if (!isJsonObject(hostConfig)) return [];
-  const securityOpt = hostConfig["SecurityOpt"];
-  return Array.isArray(securityOpt)
-    ? securityOpt.filter((entry): entry is string => typeof entry === "string")
+  return stringsOf(hostConfig["SecurityOpt"]);
+}
+
+function stringsOf(value: unknown): string[] {
+  return Array.isArray(value)
+    ? value.filter((entry): entry is string => typeof entry === "string")
     : [];
 }
 
+function isSameList(left: readonly string[], right: readonly string[]): boolean {
+  return left.length === right.length && left.every((entry, index) => entry === right[index]);
+}
+
 function isOneOf(answer: DockerDaemonAnswer, statuses: readonly number[]): boolean {
   return answer.reachable && statuses.includes(answer.status);
 }
```

Change `src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts`:

```diff
@@ -6,11 +6,11 @@ import {
   createDockerBuilderContainer,
   findDockerBuilderContainerByName,
   inspectDockerBuilderContainer,
-  isDockerBuilderSecurityOpt,
+  isCurrentDockerBuilder,
   removeDockerBuilderContainer,
   startDockerBuilderContainer,
 } from "./docker-builder-container.ts";
-import { DOCKER_BUILDER_IMAGE, type DockerBuilderImage } from "./docker-builder-image.ts";
+import type { DockerBuilderImage } from "./docker-builder-image.ts";
 import { dockerBuilderNameFor } from "./docker-builder-name.ts";
 
 /**
@@ -72,17 +72,18 @@ async function provisionDockerBuilder(deps: DockerBuilderProvisionerDependencies
   const recorded = deps.objects.dockerBuilder();
   if (recorded !== null && (await runRecordedBuilder(daemon, recorded, deps.objects))) return;
   await deps.image.ensurePresent(daemon);
-  const creation = await createDockerBuilderContainer(daemon, deps.agentId);
   const id =
-    creation.kind === "created" ? creation.id : await adoptUnrecordedDockerBuilder(daemon, deps);
+    (await createDockerBuilder(daemon, deps)) ??
+    (await adoptUnrecordedDockerBuilder(daemon, deps)) ??
+    (await createDockerBuilder(daemon, deps));
+  if (id === null) throw nameHeldError(deps);
   await deps.objects.recordDockerBuilder(id);
   await startDockerBuilderContainer(daemon, id);
 }
 
 /**
- * Starts the recorded Docker builder when it is current (pinned image and widened security
- * options) and stopped. Returns false after it forgets a builder that is missing or stale,
- * removing the latter.
+ * Starts the recorded Docker builder when it is current and stopped. Returns false after it forgets
+ * a builder that is missing or out of date, removing the latter.
  */
 async function runRecordedBuilder(
   daemon: DockerDaemonClient,
@@ -90,7 +91,7 @@ async function runRecordedBuilder(
   objects: AgentDockerObjects,
 ): Promise<boolean> {
   const state = await inspectDockerBuilderContainer(daemon, id);
-  if (state?.image === DOCKER_BUILDER_IMAGE && isDockerBuilderSecurityOpt(state.securityOpt)) {
+  if (state !== null && isCurrentDockerBuilder(state)) {
     if (!state.running) await startDockerBuilderContainer(daemon, id);
     return true;
   }
@@ -99,19 +100,34 @@ async function runRecordedBuilder(
   return false;
 }
 
+/** Creates the container; `null` when the Docker builder name is already held. */
+async function createDockerBuilder(
+  daemon: DockerDaemonClient,
+  deps: DockerBuilderProvisionerDependencies,
+): Promise<ContainerId | null> {
+  const creation = await createDockerBuilderContainer(daemon, deps.agentId);
+  return creation.kind === "created" ? creation.id : null;
+}
+
 /**
- * Runs after a name conflict: finds the agent's Docker builder that still holds its name; throws
- * when another container holds the name.
+ * Runs after a name conflict: finds the agent's Docker builder that still holds its name. Returns
+ * `null` when the name is free again, because that builder was out of date and is now removed;
+ * throws when another container holds the name.
  */
 async function adoptUnrecordedDockerBuilder(
   daemon: DockerDaemonClient,
   deps: DockerBuilderProvisionerDependencies,
-): Promise<ContainerId> {
+): Promise<ContainerId | null> {
   const id = await findDockerBuilderContainerByName(daemon, deps.agentId);
-  if (id === null) {
-    throw new Error(
-      `the Docker builder name ${dockerBuilderNameFor(deps.agentId)} is held by a container that is not the agent's Docker builder`,
-    );
-  }
-  return id;
+  if (id === null) throw nameHeldError(deps);
+  const state = await inspectDockerBuilderContainer(daemon, id);
+  if (state !== null && isCurrentDockerBuilder(state)) return id;
+  if (state !== null) await removeDockerBuilderContainer(daemon, id);
+  return null;
+}
+
+function nameHeldError(deps: DockerBuilderProvisionerDependencies): Error {
+  return new Error(
+    `the Docker builder name ${dockerBuilderNameFor(deps.agentId)} is held by a container that is not the agent's Docker builder`,
+  );
 }
```

Create `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts`:

```ts
import type { DockerImageId } from "../docker-image-id.ts";
import type { DockerRegistryHost } from "../docker-image-name.ts";

/**
 * The shell scripts of the Docker image mirror, which run inside the Docker builder with the pinned
 * image's own busybox, and the commands that run them.
 */

/** The mirror's address on the Docker builder's loopback interface. */
export const DOCKER_IMAGE_MIRROR_HOST = "127.0.0.1";
export const DOCKER_IMAGE_MIRROR_PORT = 39514;

/** Holds the scripts, the host list, BuildKit's configuration, and the copies; it survives restarts. */
const MIRROR_DIRECTORY = "$HOME/docker-image-mirror";

/** Holds pipes and the ready marker. It is on a tmpfs, so every container start begins without them. */
const RUN_DIRECTORY = "/dev/shm/docker-image-mirror";

/**
 * Serves the read-only part of the registry protocol that BuildKit pulls with. A request by tag asks
 * the plugin over the channel; a request by digest is answered from the copies alone. Its waiting
 * time is a little longer than the plugin's limit for a copy.
 */
const SERVE_SCRIPT = `# Answers one HTTP request; nc runs it with the connection as stdin and stdout.
cd "${MIRROR_DIRECTORY}" || exit 1
run=${RUN_DIRECTORY}
reply_empty() {
  printf 'HTTP/1.1 %s\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n' "$1"
  exit 0
}
reply_file() {
  printf 'HTTP/1.1 200 OK\\r\\nContent-Type: %s\\r\\nContent-Length: %s\\r\\nDocker-Content-Digest: sha256:%s\\r\\nConnection: close\\r\\n\\r\\n' "$2" "$(stat -c %s "$1")" "$3"
  [ "$method" = HEAD ] || cat "$1"
  exit 0
}
# The media type of the manifest or index in file $1; its first mention may be a child entry.
manifest_type() {
  if grep -q '"manifests"' "$1"; then
    pattern='application/vnd\\.(oci\\.image\\.index|docker\\.distribution\\.manifest\\.list)\\.v[0-9]+\\+json'
    default=application/vnd.oci.image.index.v1+json
  else
    pattern='application/vnd\\.(oci\\.image|docker\\.distribution)\\.manifest\\.v[0-9]+\\+json'
    default=application/vnd.oci.image.manifest.v1+json
  fi
  type=$(grep -oE "$pattern" "$1" | head -n 1)
  printf '%s' "\${type:-$default}"
}
# Sets blob to the file of the SHA-256 digest $1 in any copy.
find_blob() {
  case $1 in *[!0-9a-f]*) return 1 ;; esac
  [ "\${#1}" -eq 64 ] || return 1
  for blob in images/*/blobs/sha256/"$1"; do
    [ -f "$blob" ] && return 0
  done
  return 1
}
# Asks the plugin for the image named $1 and sets image to the copy it made ready.
request_image() {
  [ "\${#1}" -le 512 ] || return 1
  channel=$(cat "$run/channel" 2>/dev/null) || return 1
  [ -p "$run/requests.$channel" ] || return 1
  answer_pipe=$run/answers.$$
  rm -f "$answer_pipe"
  mkfifo "$answer_pipe" || return 1
  trap 'rm -f "$answer_pipe"' EXIT
  exec 3<>"$answer_pipe"
  printf '%s %s\\n' "$$" "$1" 1<>"$run/requests.$channel"
  waited=0
  until read -r -t 1 answer <&3; do
    waited=$((waited + 1))
    [ "$waited" -lt 630 ] && [ -d "/proc/$channel" ] || return 1
  done
  case $answer in 'ready '*) image=\${answer#ready } ;; *) return 1 ;; esac
}
read -r -t 10 method target _ || exit 0
while read -r -t 10 header; do
  [ "$header" = "$(printf '\\r')" ] && break
done
case $method in GET | HEAD) ;; *) reply_empty '405 Method Not Allowed' ;; esac
path=\${target%%\\?*}
query=\${target#"$path"}
case $path in
  /v2/) reply_empty '200 OK' ;;
  /v2/*/manifests/*) kind=manifests ;;
  /v2/*/blobs/*) kind=blobs ;;
  *) reply_empty '404 Not Found' ;;
esac
reference=\${path##*/}
repository=\${path#/v2/}
repository=\${repository%/"$kind"/*}
case $reference in
  sha256:*)
    digest=\${reference#sha256:}
    find_blob "$digest" || reply_empty '404 Not Found'
    ;;
  *)
    [ "$kind" = manifests ] || reply_empty '404 Not Found'
    host=$(printf '%s' "$query" | sed -n 's/^.*[?&]ns=\\([^&]*\\).*$/\\1/p' | sed 's/%3[Aa]/:/g')
    request_image "\${host:-docker.io}/$repository:$reference" || reply_empty '404 Not Found'
    digest=$(grep -oE '"digest" *: *"sha256:[0-9a-f]{64}"' "images/$image/index.json" | head -n 1 | grep -oE '[0-9a-f]{64}')
    find_blob "$digest" || reply_empty '404 Not Found'
    ;;
esac
if [ "$kind" = manifests ]; then
  reply_file "$blob" "$(manifest_type "$blob")" "$digest"
fi
reply_file "$blob" application/octet-stream "$digest"
`;

/** The Docker builder's end of the Docker image mirror channel: one request or answer per line. */
const CHANNEL_SCRIPT = `# Sends the mirror's image requests on stdout and hands the answers from stdin back, until it ends.
cd ${RUN_DIRECTORY} || exit 1
rm -f "requests.$$"
mkfifo "requests.$$" || exit 1
cat <>"requests.$$" &
requests_reader=$!
printf 'open\\n'
printf '%s\\n' "$$" > "channel.$$" && mv "channel.$$" channel
while read -r request answer; do
  case $request in '' | *[!0-9]*) continue ;; esac
  [ -p "answers.$request" ] && printf '%s\\n' "$answer" 1<>"answers.$request"
done
[ "$(cat channel)" = "$$" ] && rm -f channel
rm -f "requests.$$"
kill "$requests_reader"
`;

/** The rename at the end makes only complete copies visible. */
const STORE_SCRIPT = `# Stores the image archive sent on stdin as the copy $1, unless the copy exists.
cd "${MIRROR_DIRECTORY}" || exit 1
if [ -d "images/$1" ]; then
  echo stored
  exit 0
fi
copy=copies/$1.$$
trap 'rm -rf "$copy"' EXIT
mkdir "$copy" || exit 1
echo send
tar -x -o -f - -C "$copy" || exit 1
# The archive has oci-layout after every blob, so an archive that was cut off lacks it.
if [ ! -f "$copy/oci-layout" ] || [ ! -f "$copy/index.json" ]; then
  echo 'the image archive has no complete OCI layout' >&2
  exit 1
fi
# Another command may have stored the same image meanwhile; -T refuses to move into its copy.
mv -T "$copy" "images/$1" 2> /dev/null || [ -d "images/$1" ] || exit 1
echo stored
`;

const REMOVE_COPIES_SCRIPT = `# Removes every copy that is not named by an argument.
cd "${MIRROR_DIRECTORY}/images" || exit 1
for image in *; do
  [ -d "$image" ] || continue
  case " $* " in
    *" $image "*) ;;
    *) rm -rf "$image" || exit 1 ;;
  esac
done
echo removed
`;

const LIST_HOSTS_SCRIPT = `# Adds the hosts in the arguments to the host list; BuildKit reads them after a restart.
cd "${MIRROR_DIRECTORY}" || exit 1
result=configured
for host in "$@"; do
  grep -qxF "$host" hosts || printf '%s\\n' "$host" >> hosts || exit 1
  grep -qxF "[registry.\\"$host\\"]" buildkitd.toml || result=restart
done
echo "$result"
`;

const SCRIPTS = {
  serve: SERVE_SCRIPT,
  channel: CHANNEL_SCRIPT,
  store: STORE_SCRIPT,
  "remove-copies": REMOVE_COPIES_SCRIPT,
  "list-hosts": LIST_HOSTS_SCRIPT,
} as const;

/**
 * The script a Docker builder container starts with: it writes the mirror's scripts and BuildKit's
 * configuration, starts the mirror, and then becomes `buildkitCommand`. `docker.io` and every host
 * in the host list use the mirror, because BuildKit has no wildcard for Docker registry hosts.
 */
export function startWithDockerImageMirror(buildkitCommand: string): string {
  const mirrorAddress = `${DOCKER_IMAGE_MIRROR_HOST}:${DOCKER_IMAGE_MIRROR_PORT}`;
  return `set -eu
mkdir -p "${MIRROR_DIRECTORY}/images" ${RUN_DIRECTORY}
cd "${MIRROR_DIRECTORY}"
rm -rf copies
mkdir copies
touch hosts
${Object.entries(SCRIPTS).map(writeScript).join("")}{
  printf '[registry."${mirrorAddress}"]\\n  http = true\\n'
  { echo docker.io; cat hosts; } | sort -u | while read -r host; do
    printf '[registry."%s"]\\n  mirrors = ["${mirrorAddress}"]\\n' "$host"
  done
} > buildkitd.toml
while :; do
  nc -lk -s ${DOCKER_IMAGE_MIRROR_HOST} -p ${DOCKER_IMAGE_MIRROR_PORT} -e sh "${MIRROR_DIRECTORY}/serve.sh" || true
  sleep 1
done > /dev/null 2>&1 &
touch ${RUN_DIRECTORY}/ready
cd /
exec ${buildkitCommand} --config "${MIRROR_DIRECTORY}/buildkitd.toml"
`;
}

/** Opens the Docker image mirror channel; prints `open`, then image requests, until its stdin ends. */
export function mirrorChannelCommand(): readonly string[] {
  return scriptCommand("channel");
}

/** Prints `stored` when the copy exists; otherwise prints `send`, reads the archive, then `stored`. */
export function storeCopyCommand(id: DockerImageId): readonly string[] {
  return scriptCommand("store", copyNameOf(id));
}

/** Removes every copy but those of these images. */
export function removeOtherCopiesCommand(ids: readonly DockerImageId[]): readonly string[] {
  return scriptCommand("remove-copies", ...ids.map(copyNameOf));
}

/**
 * Adds the hosts to the host list and prints `configured`, or `restart` when BuildKit's
 * configuration still lacks one of them.
 */
export function listDockerRegistryHostsCommand(
  hosts: readonly DockerRegistryHost[],
): readonly string[] {
  return scriptCommand("list-hosts", ...hosts);
}

/** The directory name of an image's copy: its ID without `sha256:`. */
export function copyNameOf(id: DockerImageId): string {
  return id.slice("sha256:".length);
}

/** Runs a script once the container's start command has written the scripts. */
function scriptCommand(script: keyof typeof SCRIPTS, ...args: readonly string[]): string[] {
  const run = `until [ -f ${RUN_DIRECTORY}/ready ]; do sleep 0.1; done; exec sh "${MIRROR_DIRECTORY}/$0.sh" "$@"`;
  return ["sh", "-c", run, script, ...args];
}

function writeScript([name, text]: [string, string]): string {
  return `cat > ${name}.sh <<'END_OF_SCRIPT'\n${text}END_OF_SCRIPT\n`;
}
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

- [ ] **Step 5: Check the mirror in a throwaway container**

```bash
script="$(node -e 'import("./src/runtime-security/docker-access/docker-builder/docker-builder-container.ts").then((m) => process.stdout.write(m.DOCKER_BUILDER_START_COMMAND[2]))')"
docker run -d --name nono-paseo-mirror-check --security-opt seccomp=unconfined --security-opt apparmor=unconfined --entrypoint sh moby/buildkit@sha256:0d706fe3ed5604c894881c3c2b15a15f786f90520c3e40d3954b93c03db52585 -c "$script"
sleep 4
docker exec nono-paseo-mirror-check wget -S -O- http://127.0.0.1:39514/v2/
docker exec nono-paseo-mirror-check wget -S -O- 'http://127.0.0.1:39514/v2/library/app/manifests/dev?ns=docker.io'
docker exec nono-paseo-mirror-check buildctl debug workers
docker rm -fv nono-paseo-mirror-check
```

Expected: `HTTP/1.1 200 OK`, then `HTTP/1.1 404 Not Found` (that `wget` exits non-zero), then one
BuildKit worker.

- [ ] **Step 6: Commit**

```bash
git add src/runtime-security/docker-access/docker-builder/docker-builder-container.ts \
  src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts \
  src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts \
  test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts \
  test/runtime-security/docker-access/fake-docker-daemon.ts
git commit -m "feat: start Docker builders with a Docker image mirror (#52)"
```
