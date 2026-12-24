# Task 1: Remember an agent's Docker images

**Objective:** Give image names, image IDs, and Docker registry hosts value objects, and keep each agent's Agent Docker images in its Docker objects file.

**Dependencies:** None.

**Files:**

- Create: `src/runtime-security/docker-access/agent-docker-image.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-file.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects.ts`
- Create: `src/runtime-security/docker-access/docker-image-id.ts`
- Create: `src/runtime-security/docker-access/docker-image-name.ts`
- Modify: `src/runtime-security/docker-access/saved-agent-docker-objects.ts`
- Modify: `test/runtime-security/docker-access/agent-docker-objects-file.test.ts`
- Modify: `test/runtime-security/docker-access/agent-docker-objects.test.ts`
- Modify: `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`
- Modify: `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`
- Create: `test/runtime-security/docker-access/docker-image-name.test.ts`

**Interfaces:**

- Consumes: `createAgentDockerObjects`, `parseSavedAgentDockerObjects`, and `isJsonObject`, all existing.
- Produces:
  - `docker-image-id.ts`: `DockerImageId`; `parseDockerImageId(value: unknown): DockerImageId | null`
  - `docker-image-name.ts`: `DockerImageName`; `DockerRegistryHost`; `DOCKER_HUB_HOST`; `parseDockerImageName(value: unknown, tag?: string): DockerImageName | null`; `dockerRegistryHostOf(name: DockerImageName): DockerRegistryHost`
  - `agent-docker-image.ts`: `AgentDockerImage { name: DockerImageName; id: DockerImageId }`
  - `AgentDockerObjects.dockerImages(): readonly AgentDockerImage[]`, `.dockerImage(name): AgentDockerImage | null`, `.recordDockerImage(image): Promise<void>`, `.forgetDockerImage(image): Promise<void>`
  - `AgentDockerObjectsState.dockerImages: readonly AgentDockerImage[]`

**Notes:**

- An Agent Docker image is not an Agent Docker object. `hasNothingLeft` in `agent-docker-objects-removal.ts` stays unchanged: archiving deletes the file and with it the records, and leaves the images in the daemon.
- `forgetDockerImage` takes the whole record, so a decision made from an old daemon answer cannot forget a newer image of the same name.
- `agent-docker-objects.ts` already exceeds 250 lines. Keep it whole: it holds one aggregate.

Diffs show the lines to change with their context. New files are complete. Follow `docs/CODING_GUIDELINES.md`.

- [ ] **Step 1: Write the failing tests and their fakes**

Change `test/runtime-security/docker-access/agent-docker-objects-file.test.ts`:

```diff
@@ -9,6 +9,8 @@ import {
   agentDockerObjectsFiles,
   type AgentDockerObjectsFiles,
 } from "../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
+import { parseDockerImageId } from "../../../src/runtime-security/docker-access/docker-image-id.ts";
+import { parseDockerImageName } from "../../../src/runtime-security/docker-access/docker-image-name.ts";
 import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
 import {
   parseContainerId,
@@ -395,3 +397,40 @@ test("a saved workspace directory identity with a relative path is ignored", asy
     await fixture.cleanup();
   }
 });
+
+test("an agent's image ghcr.io/me/app:dev is remembered after a plugin restart", async (t) => {
+  const fixture = await createFileFixture();
+  t.after(() => fixture.cleanup());
+  const logger = { warn: (message: string) => fixture.warnings.push(message) };
+  const name = parseDockerImageName("ghcr.io/me/app:dev");
+  const id = parseDockerImageId(`sha256:${"1".repeat(64)}`);
+  assert.ok(name !== null && id !== null);
+  const before = await agentDockerObjectsFiles(fixture.paseoHome, logger).getOrCreate(AGENT_ID);
+  await before.recordDockerImage({ name, id });
+  const after = await agentDockerObjectsFiles(fixture.paseoHome, logger).getOrCreate(AGENT_ID);
+  assert.deepEqual(after.dockerImages(), [{ name, id }]);
+});
+
+test("a Docker objects file without usable image records keeps its containers and has no images", async (t) => {
+  for (const dockerImages of [undefined, "app", [{ name: "app", id: "latest" }]]) {
+    const fixture = await createFileFixture();
+    t.after(() => fixture.cleanup());
+    await mkdir(fixture.directory, { recursive: true });
+    await writeFile(
+      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
+      JSON.stringify({
+        agentId: AGENT_ID,
+        containers: [CONTAINER_ID],
+        networks: [],
+        volumes: [],
+        dockerImages,
+      }),
+    );
+    const objects = await agentDockerObjectsFiles(fixture.paseoHome, {
+      warn: (message) => fixture.warnings.push(message),
+    }).getOrCreate(AGENT_ID);
+    assert.deepEqual(objects.containers(), [CONTAINER_ID]);
+    assert.deepEqual(objects.dockerImages(), []);
+    assert.deepEqual(fixture.warnings, []);
+  }
+});
```

Change `test/runtime-security/docker-access/agent-docker-objects.test.ts`:

```diff
@@ -7,6 +7,9 @@ import {
   type AgentDockerObjects,
   type AgentDockerObjectsState,
 } from "../../../src/runtime-security/docker-access/agent-docker-objects.ts";
+import type { AgentDockerImage } from "../../../src/runtime-security/docker-access/agent-docker-image.ts";
+import { parseDockerImageId } from "../../../src/runtime-security/docker-access/docker-image-id.ts";
+import { parseDockerImageName } from "../../../src/runtime-security/docker-access/docker-image-name.ts";
 import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
 import {
   parseContainerId,
@@ -45,6 +48,13 @@ function volumeNameFixture(name: string): VolumeName {
   return volumeName;
 }
 
+function dockerImageFixture(name: string, character: string): AgentDockerImage {
+  const imageName = parseDockerImageName(name);
+  const id = parseDockerImageId(`sha256:${character.repeat(64)}`);
+  assert.ok(imageName !== null && id !== null);
+  return { name: imageName, id };
+}
+
 interface AggregateFixture {
   readonly objects: AgentDockerObjects;
   readonly saves: AgentDockerObjectsState[];
@@ -62,6 +72,7 @@ function createAggregate(overrides: Partial<AgentDockerObjectsState> = {}): Aggr
       dockerBuilder: null,
       workspaceDirectoryIdentity: null,
       dockerWorkspaceVolume: null,
+      dockerImages: [],
       ...overrides,
     },
     async (state) => {
@@ -224,3 +235,25 @@ test("the Docker workspace volume is not one of the agent's volumes", async () =
   await objects.forgetDockerWorkspaceVolume();
   assert.equal(saves.at(-1)?.dockerWorkspaceVolume, null);
 });
+
+test("an image name built twice belongs to the agent with the image of the second build", async () => {
+  const { objects, saves } = createAggregate();
+  const rebuilt = dockerImageFixture("app:dev", "2");
+  await objects.recordDockerImage(dockerImageFixture("app:dev", "1"));
+  await objects.recordDockerImage(rebuilt);
+  assert.deepEqual(objects.dockerImages(), [rebuilt]);
+  assert.deepEqual(objects.dockerImage(rebuilt.name), rebuilt);
+  assert.deepEqual(saves.at(-1)?.dockerImages, [rebuilt]);
+});
+
+test("forgetting an earlier image of app:dev keeps the image app:dev was rebuilt to", async () => {
+  const { objects } = createAggregate();
+  const earlier = dockerImageFixture("app:dev", "1");
+  const rebuilt = dockerImageFixture("app:dev", "2");
+  await objects.recordDockerImage(earlier);
+  await objects.recordDockerImage(rebuilt);
+  await objects.forgetDockerImage(earlier);
+  assert.deepEqual(objects.dockerImages(), [rebuilt]);
+  await objects.forgetDockerImage(rebuilt);
+  assert.equal(objects.dockerImage(rebuilt.name), null);
+});
```

Change `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`:

```diff
@@ -44,6 +44,7 @@ async function createFixture(t: TestContext): Promise<Fixture> {
       dockerBuilder: null,
       workspaceDirectoryIdentity: null,
       dockerWorkspaceVolume: null,
+      dockerImages: [],
     },
     async () => {},
   );
```

Change `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`:

```diff
@@ -55,6 +55,7 @@ function emptyObjects(agent = AGENT_ID): AgentDockerObjects {
       dockerBuilder: null,
       workspaceDirectoryIdentity: null,
       dockerWorkspaceVolume: null,
+      dockerImages: [],
     },
     async () => {},
   );
```

Create `test/runtime-security/docker-access/docker-image-name.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDockerImageName,
  dockerRegistryHostOf,
} from "../../../src/runtime-security/docker-access/docker-image-name.ts";

/** The full form of Docker image names and the Docker registry hosts they belong to. */

const FULL_NAMES: Readonly<Record<string, string>> = {
  app: "docker.io/library/app:latest",
  "app:dev": "docker.io/library/app:dev",
  "me/app": "docker.io/me/app:latest",
  "docker.io/app:dev": "docker.io/library/app:dev",
  "index.docker.io/me/app": "docker.io/me/app:latest",
  "ghcr.io/me/app:dev": "ghcr.io/me/app:dev",
  "localhost/app": "localhost/app:latest",
  "localhost:5000/app:dev": "localhost:5000/app:dev",
};

for (const [written, full] of Object.entries(FULL_NAMES)) {
  test(`the image name ${written} stands for ${full}`, () => {
    assert.equal(parseDockerImageName(written), full);
  });
}

test("a tag given separately replaces the tag in the image name", () => {
  assert.equal(parseDockerImageName("ghcr.io/me/app:old", "dev"), "ghcr.io/me/app:dev");
});

test("the image name localhost:5000/app belongs to the Docker registry host localhost:5000", () => {
  const name = parseDockerImageName("localhost:5000/app");
  assert.ok(name !== null);
  assert.equal(dockerRegistryHostOf(name), "localhost:5000");
});

test("a Docker registry host that could add BuildKit configuration is not part of an image name", () => {
  for (const host of [
    'evil.io"]',
    "evil.io\n[worker.oci]",
    "evil.io mirrors",
    "evil.io'",
    "a..io",
  ]) {
    assert.equal(parseDockerImageName(`${host}/app:dev`), null, host);
  }
});

test("text that names no image by tag is not an image name", () => {
  const rejected = [
    "",
    "App",
    "app:",
    "app:-dev",
    "me//app",
    "../app",
    `app@sha256:${"0".repeat(64)}`,
    `${"a".repeat(600)}:dev`,
    42,
  ];
  for (const value of rejected) assert.equal(parseDockerImageName(value), null, String(value));
});
```

- [ ] **Step 2: Run the tests to see them fail**

```bash
node --test \
  test/runtime-security/docker-access/agent-docker-objects-file.test.ts \
  test/runtime-security/docker-access/agent-docker-objects.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-builders.test.ts \
  test/runtime-security/docker-access/docker-image-name.test.ts
```

Expected: FAIL. The three changed or new test files that import the new modules fail with `Cannot find module`: `docker-image-name.test.ts`, `agent-docker-objects.test.ts`, and `agent-docker-objects-file.test.ts`. The two Docker builder test files still pass; their new `dockerImages: []` is only needed by the type check.

- [ ] **Step 3: Implement**

Create `src/runtime-security/docker-access/agent-docker-image.ts`:

```ts
import type { DockerImageId } from "./docker-image-id.ts";
import type { DockerImageName } from "./docker-image-name.ts";

/**
 * The Agent Docker image.
 */

/** An image name an agent built, loaded, or tagged, and the image it pointed to at that time. */
export interface AgentDockerImage {
  readonly name: DockerImageName;
  readonly id: DockerImageId;
}
```

Change `src/runtime-security/docker-access/agent-docker-objects-file.ts`:

```diff
@@ -159,6 +159,7 @@ function emptyState(agentId: AgentId): AgentDockerObjectsState {
     dockerBuilder: null,
     workspaceDirectoryIdentity: null,
     dockerWorkspaceVolume: null,
+    dockerImages: [],
   };
 }
 
```

Change `src/runtime-security/docker-access/agent-docker-objects.ts`:

```diff
@@ -1,5 +1,7 @@
 import type { AgentId } from "../agent-id.ts";
+import type { AgentDockerImage } from "./agent-docker-image.ts";
 import { agentPathKeyFor, type AgentPathKey } from "./agent-path-key.ts";
+import type { DockerImageName } from "./docker-image-name.ts";
 import type { ContainerId, NetworkId } from "./docker-object-id.ts";
 import {
   MOUNT_PERMISSION_NOT_CHECKED,
@@ -45,6 +47,8 @@ export interface AgentDockerObjectsState {
   readonly workspaceDirectoryIdentity: WorkspaceDirectoryIdentity | null;
   /** Recorded before the volume is created, so clean-up always finds it. */
   readonly dockerWorkspaceVolume: DockerWorkspaceVolume | null;
+  /** The agent's Agent Docker images, one per name. */
+  readonly dockerImages: readonly AgentDockerImage[];
 }
 
 /**
@@ -87,6 +91,14 @@ export interface AgentDockerObjects {
   ): Promise<void>;
   recordDockerWorkspaceVolume(volume: DockerWorkspaceVolume): Promise<void>;
   forgetDockerWorkspaceVolume(): Promise<void>;
+  /** The agent's Agent Docker images. They are not Agent Docker objects: archiving keeps them. */
+  dockerImages(): readonly AgentDockerImage[];
+  /** The Agent Docker image of this name, or `null`. */
+  dockerImage(name: DockerImageName): AgentDockerImage | null;
+  /** Records the image, replacing the name's earlier record; resolves when it is saved. */
+  recordDockerImage(image: AgentDockerImage): Promise<void>;
+  /** Forgets the name unless it was recorded for another image since; resolves when it is saved. */
+  forgetDockerImage(image: AgentDockerImage): Promise<void>;
   /** Returns a read-only copy of the objects at this moment for the request policy. */
   snapshot(): AgentDockerObjectsSnapshot;
   /** Saves the current state even when nothing changed; resolves when saved. Never rejects. */
@@ -144,6 +156,18 @@ export function createAgentDockerObjects(
       change((current) => {
         current.dockerWorkspaceVolume = null;
       }),
+    dockerImages: () => [...objects.dockerImages.values()],
+    dockerImage: (name) => objects.dockerImages.get(name) ?? null,
+    recordDockerImage: (image) =>
+      change((current) => {
+        current.dockerImages.set(image.name, image);
+      }),
+    forgetDockerImage: (image) =>
+      change((current) => {
+        if (current.dockerImages.get(image.name)?.id === image.id) {
+          current.dockerImages.delete(image.name);
+        }
+      }),
     snapshot: () => snapshotObjects(objects),
     saveState: () => save(snapshotOf(objects)),
     reserveAnonymousVolumeName: () => {
@@ -164,6 +188,7 @@ interface MutableObjects {
   dockerBuilder: ContainerId | null;
   workspaceDirectoryIdentity: WorkspaceDirectoryIdentity | null;
   dockerWorkspaceVolume: DockerWorkspaceVolume | null;
+  readonly dockerImages: Map<DockerImageName, AgentDockerImage>;
   /** Not saved: it is checked each time Paseo opens the agent. */
   mountPermission: MountPermission;
 }
@@ -182,6 +207,7 @@ function mutableObjects(state: AgentDockerObjectsState): MutableObjects {
         : null,
     workspaceDirectoryIdentity: state.workspaceDirectoryIdentity,
     dockerWorkspaceVolume: state.dockerWorkspaceVolume,
+    dockerImages: new Map(state.dockerImages.map((image) => [image.name, image])),
     mountPermission: MOUNT_PERMISSION_NOT_CHECKED,
   };
 }
@@ -196,6 +222,7 @@ function snapshotOf(objects: MutableObjects): AgentDockerObjectsState {
     dockerBuilder: objects.dockerBuilder,
     workspaceDirectoryIdentity: objects.workspaceDirectoryIdentity,
     dockerWorkspaceVolume: objects.dockerWorkspaceVolume,
+    dockerImages: [...objects.dockerImages.values()],
   };
 }
 
```

Create `src/runtime-security/docker-access/docker-image-id.ts`:

```ts
/**
 * The Docker image ID value object.
 */

declare const dockerImageIdBrand: unique symbol;

/**
 * The ID the daemon gives an image, `sha256:` and 64 lower-case hex digits. Only `parseDockerImageId`
 * creates it, from a daemon answer, the file that keeps an agent's Docker objects, or a copy's name.
 */
export type DockerImageId = string & { readonly [dockerImageIdBrand]: "DockerImageId" };

const DOCKER_IMAGE_ID_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** Returns the image ID, or `null` for anything else. */
export function parseDockerImageId(value: unknown): DockerImageId | null {
  return typeof value === "string" && DOCKER_IMAGE_ID_PATTERN.test(value)
    ? (value as DockerImageId)
    : null;
}
```

Create `src/runtime-security/docker-access/docker-image-name.ts`:

```ts
/**
 * The Docker image name value object in its full form, and the Docker registry host it belongs to.
 */

declare const dockerImageNameBrand: unique symbol;
declare const dockerRegistryHostBrand: unique symbol;

/**
 * An image name with its Docker registry host and tag, such as `docker.io/library/app:latest` or
 * `ghcr.io/me/app:dev`. Only `parseDockerImageName` creates it, so two spellings of one name are equal
 * strings.
 */
export type DockerImageName = string & { readonly [dockerImageNameBrand]: "DockerImageName" };

/**
 * The host, with an optional port, of the registry an image name belongs to. It holds only letters,
 * digits, dots, hyphens, and the port's colon, so it is safe inside BuildKit's configuration.
 */
export type DockerRegistryHost = string & {
  readonly [dockerRegistryHostBrand]: "DockerRegistryHost";
};

/** The registry of names without a host. */
export const DOCKER_HUB_HOST = "docker.io" as DockerRegistryHost;

const MAX_IMAGE_NAME_LENGTH = 512;
const HOST_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*(?::\d{1,5})?$/;
const PATH_COMPONENT_PATTERN = /^[a-z0-9]+(?:(?:\.|__?|-+)[a-z0-9]+)*$/;
const TAG_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

/**
 * Returns the full form of an image name: `app` becomes `docker.io/library/app:latest`. `tag`, when
 * given, replaces the name's own tag. Returns `null` for anything that is not an image name,
 * including a reference by digest, which no tag can move.
 */
export function parseDockerImageName(value: unknown, tag?: string): DockerImageName | null {
  if (typeof value !== "string" || value.length > MAX_IMAGE_NAME_LENGTH) return null;
  const tagStart = value.indexOf(":", value.lastIndexOf("/") + 1);
  const repository = tagStart === -1 ? value : value.slice(0, tagStart);
  const effectiveTag = tag ?? (tagStart === -1 ? "latest" : value.slice(tagStart + 1));
  const { host, components } = splitRepository(repository);
  if (!HOST_PATTERN.test(host) || !TAG_PATTERN.test(effectiveTag)) return null;
  if (!components.every((component) => PATH_COMPONENT_PATTERN.test(component))) return null;
  return `${host}/${components.join("/")}:${effectiveTag}` as DockerImageName;
}

/** The Docker registry host of a full image name. */
export function dockerRegistryHostOf(name: DockerImageName): DockerRegistryHost {
  return name.slice(0, name.indexOf("/")) as DockerRegistryHost;
}

/** Docker treats the first component as a host only when it cannot be part of a path. */
function splitRepository(repository: string): {
  readonly host: string;
  readonly components: readonly string[];
} {
  const [first = "", ...rest] = repository.split("/");
  const hasHost = rest.length > 0 && (/[.:A-Z]/.test(first) || first === "localhost");
  const host = !hasHost || first === "index.docker.io" ? DOCKER_HUB_HOST : first;
  const components = hasHost ? rest : [first, ...rest];
  return {
    host,
    components:
      host === DOCKER_HUB_HOST && components.length === 1 ? ["library", ...components] : components,
  };
}
```

Change `src/runtime-security/docker-access/saved-agent-docker-objects.ts`:

```diff
@@ -2,7 +2,10 @@ import { parseAbsolutePath } from "../absolute-path.ts";
 import { agentIdFrom, type AgentId } from "../agent-id.ts";
 import { isJsonObject } from "../json-object.ts";
 import { parseJsonOrNull } from "../parse-json.ts";
+import type { AgentDockerImage } from "./agent-docker-image.ts";
 import type { AgentDockerObjectsState } from "./agent-docker-objects.ts";
+import { parseDockerImageId } from "./docker-image-id.ts";
+import { parseDockerImageName } from "./docker-image-name.ts";
 import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
 import type { DockerWorkspaceVolume } from "./docker-workspace-mounts/docker-workspace-volume.ts";
 import type { WorkspaceDirectoryIdentity } from "./docker-workspace-mounts/workspace-directory-identity.ts";
@@ -12,7 +15,7 @@ import { parseVolumeName } from "./volume-name.ts";
 
 /**
  * Parses the file's text; `null` when it is not usable. Records added later than the lists are
- * `null` or zero when they are missing or invalid, so older files stay valid.
+ * `null`, zero, or empty when they are missing or invalid, so older files stay valid.
  */
 export function parseSavedAgentDockerObjects(text: string): AgentDockerObjectsState | null {
   const savedState = parseJsonOrNull(text);
@@ -31,6 +34,7 @@ export function parseSavedAgentDockerObjects(text: string): AgentDockerObjectsSt
     dockerBuilder: parseContainerId(savedState["dockerBuilder"]),
     workspaceDirectoryIdentity: parseIdentity(savedState["workspaceDirectoryIdentity"]),
     dockerWorkspaceVolume: parseWorkspaceVolume(savedState["dockerWorkspaceVolume"]),
+    dockerImages: parseList(savedState["dockerImages"], parseDockerImage) ?? [],
   };
 }
 
@@ -71,3 +75,10 @@ function parseWorkspaceVolume(savedVolume: unknown): DockerWorkspaceVolume | nul
   const workspaceDirectory = parseAbsolutePath(savedVolume["workspaceDirectory"]);
   return name !== null && workspaceDirectory !== null ? { name, workspaceDirectory } : null;
 }
+
+function parseDockerImage(savedImage: unknown): AgentDockerImage | null {
+  if (!isJsonObject(savedImage)) return null;
+  const name = parseDockerImageName(savedImage["name"]);
+  const id = parseDockerImageId(savedImage["id"]);
+  return name !== null && id !== null ? { name, id } : null;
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
git add src/runtime-security/docker-access/agent-docker-image.ts \
  src/runtime-security/docker-access/agent-docker-objects-file.ts \
  src/runtime-security/docker-access/agent-docker-objects.ts \
  src/runtime-security/docker-access/docker-image-id.ts \
  src/runtime-security/docker-access/docker-image-name.ts \
  src/runtime-security/docker-access/saved-agent-docker-objects.ts \
  test/runtime-security/docker-access/agent-docker-objects-file.test.ts \
  test/runtime-security/docker-access/agent-docker-objects.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts \
  test/runtime-security/docker-access/docker-builder/docker-builders.test.ts \
  test/runtime-security/docker-access/docker-image-name.test.ts
git commit -m "feat: remember an agent's Docker images (#52)"
```
