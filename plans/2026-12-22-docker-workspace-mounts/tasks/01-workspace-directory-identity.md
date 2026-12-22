# Task 1: Workspace directory identity and Docker workspace volume records

**Objective:** Model the workspace directory identity, the Docker workspace volume, and the agent's permission to use Docker workspace mounts, and keep the first two in the file that keeps the agent's Docker objects.

**Dependencies:** none.

**Context:** Glossary (`docs/contexts/runtime-security/CONTEXT.md`): a *Workspace directory identity* is the real path plus device and inode numbers of a workspace directory. A *Docker workspace volume* is the per-agent Docker volume, created by the plugin, that stands for that directory. All commands run from the repository root; run `pnpm install --frozen-lockfile` first if `node_modules` is missing.

**Files:**
- Create: `src/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.ts`
- Create: `src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts`
- Create: `src/runtime-security/docker-access/docker-workspace-mounts/mount-permission.ts`
- Create: `src/runtime-security/absolute-path.ts`
- Modify: `src/runtime-security/profile-application/directory-path.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-file.ts`
- Modify: `package.json` (`test` script)
- Test: `test/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.test.ts`
- Test: `test/runtime-security/docker-access/agent-docker-objects.test.ts`, `agent-docker-objects-file.test.ts`
- Modify (new required fields): `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts`, `docker-builder/docker-builder-provisioner.test.ts`, `docker-builder/docker-builders.test.ts`

**Interfaces produced:**

```ts
// runtime-security/absolute-path.ts
type AbsolutePath   // branded string: absolute and normalised; the path may not exist
parseAbsolutePath(value: unknown): AbsolutePath | null
isPathWithin(scope: AbsolutePath, candidate: AbsolutePath): boolean

// profile-application/directory-path.ts: DirectoryPath is now an AbsolutePath

// docker-workspace-mounts/workspace-directory-identity.ts
interface WorkspaceDirectoryIdentity { realPath: AbsolutePath; device: string; inode: string }
readWorkspaceDirectoryIdentity(directory: AbsolutePath): Promise<WorkspaceDirectoryIdentity | null>
isUnchanged(identity: WorkspaceDirectoryIdentity): Promise<boolean>
parseWorkspaceDirectoryIdentity(savedIdentity: unknown): WorkspaceDirectoryIdentity | null

// docker-workspace-mounts/docker-workspace-volume.ts
interface DockerWorkspaceVolume { name: VolumeName; workspaceDirectory: AbsolutePath }
dockerWorkspaceVolumeName(agentId: AgentId): VolumeName
parseDockerWorkspaceVolume(savedVolume: unknown): DockerWorkspaceVolume | null

// docker-workspace-mounts/mount-permission.ts
type MountPermission =
  | { allowed: true; workspaceDirectory: AbsolutePath }
  | { allowed: false; reason: string }

// additions to AgentDockerObjects
workspaceDirectoryIdentity(): WorkspaceDirectoryIdentity | null
dockerWorkspaceVolume(): DockerWorkspaceVolume | null
mountPermission(): MountPermission
resetMountPermission(): void
recordWorkspaceDirectory(identity: WorkspaceDirectoryIdentity | null, permission: MountPermission): Promise<void>
recordDockerWorkspaceVolume(volume: DockerWorkspaceVolume): Promise<void>
forgetDockerWorkspaceVolume(): Promise<void>
// AgentDockerObjectsSnapshot gains: mountPermission, dockerWorkspaceVolume
```

The two `parse...(saved...: unknown)` functions take `unknown` because they read unvalidated JSON from the agent's saved file, as `parseVolumeName` and `parseContainerId` do.

- [ ] **Step 1: Run the new test directory**

In `package.json`, add `test/runtime-security/docker-access/docker-workspace-mounts/*.test.ts` to the end of the `test` script's file list.

- [ ] **Step 2: Write the failing identity tests**

`test/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  isUnchanged,
  parseWorkspaceDirectoryIdentity,
  readWorkspaceDirectoryIdentity,
} from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";

/** The Workspace directory identity: unchanged, replaced, and missing workspace directories. */

async function createWorkspace(t: TestContext) {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "identity-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "workspace"));
  const workspace = await resolveDirectoryPath(join(root, "workspace"), "workspace directory");
  const identity = await readWorkspaceDirectoryIdentity(workspace);
  assert.ok(identity !== null);
  return { root, workspace, identity };
}

test("a workspace directory that was not moved or replaced is recognised as unchanged", async (t) => {
  const { identity } = await createWorkspace(t);
  assert.equal(await isUnchanged(identity), true);
});

test("a workspace directory replaced by a symlink to another directory is not recognised", async (t) => {
  const { root, workspace, identity } = await createWorkspace(t);
  await rename(workspace, join(root, "moved"));
  await mkdir(join(root, "other"));
  await symlink(join(root, "other"), workspace);
  assert.equal(await isUnchanged(identity), false);
});

test("a workspace directory replaced by a new directory at the same path is not recognised", async (t) => {
  const { root, workspace, identity } = await createWorkspace(t);
  await rename(workspace, join(root, "moved"));
  await mkdir(workspace);
  assert.equal(await isUnchanged(identity), false);
});

test("a workspace directory that no longer exists is not recognised", async (t) => {
  const { root, workspace, identity } = await createWorkspace(t);
  await rename(workspace, join(root, "moved"));
  assert.equal(await isUnchanged(identity), false);
});

test("a saved identity with a relative path is ignored", () => {
  assert.equal(
    parseWorkspaceDirectoryIdentity({ realPath: "workspace", device: "1", inode: "2" }),
    null,
  );
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.test.ts`
Expected: FAIL, `Cannot find module .../workspace-directory-identity.ts`

- [ ] **Step 4: Add the absolute path value object**

`src/runtime-security/absolute-path.ts`:

```ts
import { isAbsolute, relative, resolve, sep } from "node:path";

/** Absolute, normalised host paths and containment between them. */

declare const absolutePathBrand: unique symbol;

/** An absolute path without `.`, `..`, or a trailing slash; it may name a file or nothing. */
export type AbsolutePath = string & { readonly [absolutePathBrand]: "AbsolutePath" };

/** Normalises an absolute path; `null` for anything else. */
export function parseAbsolutePath(value: unknown): AbsolutePath | null {
  return typeof value === "string" && isAbsolute(value) ? (resolve(value) as AbsolutePath) : null;
}

/** Reports whether `candidate` is `scope` itself or lies beneath it; neither has to exist. */
export function isPathWithin(scope: AbsolutePath, candidate: AbsolutePath): boolean {
  const difference = relative(scope, candidate);
  if (difference === "") {
    return true;
  }
  return !isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`);
}
```

In `directory-path.ts`:

- Change the `node:path` import to `import { isAbsolute } from "node:path";` and add `import { isPathWithin, type AbsolutePath } from "../absolute-path.ts";`.
- Change the type to `export type DirectoryPath = AbsolutePath & { readonly [directoryPathBrand]: "DirectoryPath" };`, keeping its JSDoc.
- Replace the body of `isWithinDirectory` with `return isPathWithin(scope, candidate);`, keeping its JSDoc.

- [ ] **Step 5: Create the three modules**

`docker-workspace-mounts/workspace-directory-identity.ts`:

```ts
import { lstat, realpath } from "node:fs/promises";
import { parseAbsolutePath, type AbsolutePath } from "../../absolute-path.ts";
import { isJsonObject } from "../strict-json.ts";

/**
 * The Workspace directory identity: what tells one workspace directory apart from another put at
 * the same path.
 */

/** A workspace directory's real path and the device and inode numbers of the directory itself. */
export interface WorkspaceDirectoryIdentity {
  /** The directory may be gone since it was recorded. */
  readonly realPath: AbsolutePath;
  /** A decimal string, because device and inode numbers can exceed 2^53. */
  readonly device: string;
  readonly inode: string;
}

/**
 * The identity of the directory at `directory`; `null` when the path is missing, is not a
 * directory, is a symlink, or no longer resolves to itself.
 */
export async function readWorkspaceDirectoryIdentity(
  directory: AbsolutePath,
): Promise<WorkspaceDirectoryIdentity | null> {
  try {
    const entry = await lstat(directory, { bigint: true });
    if (!entry.isDirectory() || (await realpath(directory)) !== directory) return null;
    return { realPath: directory, device: String(entry.dev), inode: String(entry.ino) };
  } catch {
    return null;
  }
}

/** Whether the recorded directory is still the one at its path. */
export async function isUnchanged(identity: WorkspaceDirectoryIdentity): Promise<boolean> {
  const current = await readWorkspaceDirectoryIdentity(identity.realPath);
  return current !== null && current.device === identity.device && current.inode === identity.inode;
}

/** Restores an identity from the agent's saved file; `null` for anything else. */
export function parseWorkspaceDirectoryIdentity(
  savedIdentity: unknown,
): WorkspaceDirectoryIdentity | null {
  if (!isJsonObject(savedIdentity)) return null;
  const realPath = parseAbsolutePath(savedIdentity["realPath"]);
  const device = savedIdentity["device"];
  const inode = savedIdentity["inode"];
  return realPath !== null && typeof device === "string" && typeof inode === "string"
    ? { realPath, device, inode }
    : null;
}
```

`docker-workspace-mounts/docker-workspace-volume.ts`:

```ts
import { parseAbsolutePath, type AbsolutePath } from "../../absolute-path.ts";
import type { AgentId } from "../../agent-id.ts";
import { agentPathKeyFor } from "../agent-path-key.ts";
import { isJsonObject } from "../strict-json.ts";
import { GENERATED_VOLUME_NAME_PREFIX, parseVolumeName, type VolumeName } from "../volume-name.ts";

/**
 * The Docker workspace volume: the per-agent volume that stands for the agent's workspace
 * directory.
 */

/** An agent's Docker workspace volume and the workspace directory it is bound to. */
export interface DockerWorkspaceVolume {
  readonly name: VolumeName;
  readonly workspaceDirectory: AbsolutePath;
}

/** The agent's volume name; its reserved prefix keeps any client from creating it. */
export function dockerWorkspaceVolumeName(agentId: AgentId): VolumeName {
  const name = parseVolumeName(
    `${GENERATED_VOLUME_NAME_PREFIX}${agentPathKeyFor(agentId)}-workspace`,
  );
  if (name === null) {
    throw new Error(`The Docker workspace volume name for agent "${agentId}" is invalid.`);
  }
  return name;
}

/** Restores the volume from the agent's saved file; `null` for anything else. */
export function parseDockerWorkspaceVolume(savedVolume: unknown): DockerWorkspaceVolume | null {
  if (!isJsonObject(savedVolume)) return null;
  const name = parseVolumeName(savedVolume["name"]);
  const workspaceDirectory = parseAbsolutePath(savedVolume["workspaceDirectory"]);
  return name !== null && workspaceDirectory !== null ? { name, workspaceDirectory } : null;
}
```

`docker-workspace-mounts/mount-permission.ts`:

```ts
import type { AbsolutePath } from "../../absolute-path.ts";

/**
 * Whether an agent may use Docker workspace mounts, with the workspace directory they are limited
 * to or the reason they are refused.
 */

export type MountPermission =
  | { readonly allowed: true; readonly workspaceDirectory: AbsolutePath }
  | { readonly allowed: false; readonly reason: string };

/** The permission until the check has run for the current opening of the agent. */
export const MOUNT_PERMISSION_NOT_CHECKED: MountPermission = {
  allowed: false,
  reason: "permission has not been checked yet; it is checked when Paseo opens the agent",
};
```

- [ ] **Step 6: Run the identity tests**

Run: `node --test test/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.test.ts`
Expected: PASS, 5 tests

- [ ] **Step 7: Write the failing agent state tests**

In `agent-docker-objects.test.ts`, add `workspaceDirectoryIdentity: null,` and `dockerWorkspaceVolume: null,` to the state in `createAggregate`, add these imports, and append:

```ts
import { dockerWorkspaceVolumeName } from "../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import { parseAbsolutePath } from "../../../src/runtime-security/absolute-path.ts";
```

```ts
const WORKSPACE = parseAbsolutePath("/work/agent")!;
const WORKSPACE_IDENTITY = { realPath: WORKSPACE, device: "1", inode: "2" };
const ALLOWED = { allowed: true, workspaceDirectory: WORKSPACE } as const;

test("an agent whose mount permission was never checked may not use Docker workspace mounts", () => {
  const { objects } = createAggregate();
  assert.equal(objects.mountPermission().allowed, false);
});

test("an agent allowed to mount its workspace directory may use Docker workspace mounts of it", async () => {
  const { objects } = createAggregate();
  await objects.recordWorkspaceDirectory(WORKSPACE_IDENTITY, ALLOWED);
  assert.deepEqual(objects.mountPermission(), ALLOWED);
});

test("an agent refused Docker workspace mounts keeps its workspace directory identity and the reason", async () => {
  const { objects } = createAggregate();
  await objects.recordWorkspaceDirectory(WORKSPACE_IDENTITY, {
    allowed: false,
    reason: "a path is denied",
  });
  assert.deepEqual(objects.mountPermission(), { allowed: false, reason: "a path is denied" });
  assert.deepEqual(objects.workspaceDirectoryIdentity(), WORKSPACE_IDENTITY);
});

test("an agent opened again may not use Docker workspace mounts until its permission is checked again", async () => {
  const { objects } = createAggregate();
  await objects.recordWorkspaceDirectory(WORKSPACE_IDENTITY, ALLOWED);
  objects.resetMountPermission();
  assert.equal(objects.mountPermission().allowed, false);
});

test("the Docker workspace volume is not one of the agent's volumes", async () => {
  const { objects, saves } = createAggregate();
  const name = dockerWorkspaceVolumeName(AGENT_ID);
  await objects.recordDockerWorkspaceVolume({ name, workspaceDirectory: WORKSPACE });
  assert.equal(objects.hasVolume(name), false);
  assert.deepEqual(objects.volumes(), []);
  assert.equal(saves.at(-1)?.dockerWorkspaceVolume?.name, name);
  await objects.forgetDockerWorkspaceVolume();
  assert.equal(saves.at(-1)?.dockerWorkspaceVolume, null);
});
```

Append to `agent-docker-objects-file.test.ts` (add the imports of `parseAbsolutePath` and `dockerWorkspaceVolumeName`):

```ts
test("the workspace directory identity and Docker workspace volume survive a plugin restart", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "nono-paseo-records-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const paseoHome = await resolveDirectoryPath(home, "Paseo home directory");
  const agentId = agentIdFrom("agent-1");
  const workspaceDirectory = parseAbsolutePath("/work/agent")!;
  const identity = { realPath: workspaceDirectory, device: "1", inode: "2" };
  const volume = { name: dockerWorkspaceVolumeName(agentId), workspaceDirectory };
  const before = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentId,
  );
  await before.recordWorkspaceDirectory(identity, { allowed: true, workspaceDirectory });
  await before.recordDockerWorkspaceVolume(volume);

  const after = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentId,
  );
  assert.deepEqual(after.workspaceDirectoryIdentity(), identity);
  assert.deepEqual(after.dockerWorkspaceVolume(), volume);
  assert.equal(after.mountPermission().allowed, false);
});

test("a Docker objects file saved without workspace records loads with no identity and no Docker workspace volume", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    const stored = {
      agentId: "agent-1",
      containers: [CONTAINER_ID],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
    };
    await writeFile(
      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
      JSON.stringify(stored),
      "utf8",
    );
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(objects.containers(), [CONTAINER_ID]);
    assert.equal(objects.workspaceDirectoryIdentity(), null);
    assert.equal(objects.dockerWorkspaceVolume(), null);
    assert.deepEqual(fixture.warnings, []);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 8: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/agent-docker-objects.test.ts test/runtime-security/docker-access/agent-docker-objects-file.test.ts`
Expected: FAIL, `objects.mountPermission is not a function`

- [ ] **Step 9: Extend `agent-docker-objects.ts`**

Add imports:

```ts
import {
  MOUNT_PERMISSION_NOT_CHECKED,
  type MountPermission,
} from "./docker-workspace-mounts/mount-permission.ts";
import type { DockerWorkspaceVolume } from "./docker-workspace-mounts/docker-workspace-volume.ts";
import type { WorkspaceDirectoryIdentity } from "./docker-workspace-mounts/workspace-directory-identity.ts";
```

Add to `AgentDockerObjectsSnapshot`:

```ts
  readonly mountPermission: MountPermission;
  /** Kept apart from `volumes`, so the agent cannot reach it by name. */
  readonly dockerWorkspaceVolume: DockerWorkspaceVolume | null;
```

Add to `AgentDockerObjectsState`:

```ts
  /** The identity recorded when Paseo last opened the agent. */
  readonly workspaceDirectoryIdentity: WorkspaceDirectoryIdentity | null;
  /** Recorded before the volume is created, so clean-up always finds it. */
  readonly dockerWorkspaceVolume: DockerWorkspaceVolume | null;
```

Add to `AgentDockerObjects`:

```ts
  workspaceDirectoryIdentity(): WorkspaceDirectoryIdentity | null;
  dockerWorkspaceVolume(): DockerWorkspaceVolume | null;
  mountPermission(): MountPermission;
  /** Refuses Docker workspace mounts until the permission is checked again; nothing is saved. */
  resetMountPermission(): void;
  /** Saves the identity and keeps the permission in memory. */
  recordWorkspaceDirectory(
    identity: WorkspaceDirectoryIdentity | null,
    permission: MountPermission,
  ): Promise<void>;
  recordDockerWorkspaceVolume(volume: DockerWorkspaceVolume): Promise<void>;
  forgetDockerWorkspaceVolume(): Promise<void>;
```

Add to `MutableObjects`:

```ts
  workspaceDirectoryIdentity: WorkspaceDirectoryIdentity | null;
  dockerWorkspaceVolume: DockerWorkspaceVolume | null;
  /** Not saved: it is checked each time Paseo opens the agent. */
  mountPermission: MountPermission;
```

Add to the object returned by `mutableObjects`:

```ts
    workspaceDirectoryIdentity: state.workspaceDirectoryIdentity,
    dockerWorkspaceVolume: state.dockerWorkspaceVolume,
    mountPermission: MOUNT_PERMISSION_NOT_CHECKED,
```

Add to the object returned by `snapshotOf`:

```ts
    workspaceDirectoryIdentity: objects.workspaceDirectoryIdentity,
    dockerWorkspaceVolume: objects.dockerWorkspaceVolume,
```

Add to the object returned by `snapshotObjects`:

```ts
    mountPermission: objects.mountPermission,
    dockerWorkspaceVolume: objects.dockerWorkspaceVolume,
```

Add to the object returned by `createAgentDockerObjects`:

```ts
    workspaceDirectoryIdentity: () => objects.workspaceDirectoryIdentity,
    dockerWorkspaceVolume: () => objects.dockerWorkspaceVolume,
    mountPermission: () => objects.mountPermission,
    resetMountPermission: () => {
      objects.mountPermission = MOUNT_PERMISSION_NOT_CHECKED;
    },
    recordWorkspaceDirectory: (identity, permission) =>
      change((current) => {
        current.workspaceDirectoryIdentity = identity;
        current.mountPermission = permission;
      }),
    recordDockerWorkspaceVolume: (volume) =>
      change((current) => {
        current.dockerWorkspaceVolume = volume;
      }),
    forgetDockerWorkspaceVolume: () =>
      change((current) => {
        current.dockerWorkspaceVolume = null;
      }),
```

- [ ] **Step 10: Extend `agent-docker-objects-file.ts`**

Add imports:

```ts
import { parseDockerWorkspaceVolume } from "./docker-workspace-mounts/docker-workspace-volume.ts";
import { parseWorkspaceDirectoryIdentity } from "./docker-workspace-mounts/workspace-directory-identity.ts";
```

In `parseState`, replace the final `return` with:

```ts
  return {
    agentId,
    containers,
    networks,
    volumes,
    anonymousVolumeCount,
    dockerBuilder,
    workspaceDirectoryIdentity: parseWorkspaceDirectoryIdentity(
      candidate["workspaceDirectoryIdentity"],
    ),
    dockerWorkspaceVolume: parseDockerWorkspaceVolume(candidate["dockerWorkspaceVolume"]),
  };
```

Add to `emptyState`:

```ts
    workspaceDirectoryIdentity: null,
    dockerWorkspaceVolume: null,
```

- [ ] **Step 11: Update the other test fixtures**

Add `workspaceDirectoryIdentity: null,` and `dockerWorkspaceVolume: null,` to the `createAgentDockerObjects` states in `docker-builder-provisioner.test.ts` and `docker-builders.test.ts` (`emptyObjects`).

In `request-policy-test-support.ts`, import the two types, extend `SnapshotOptions` and `snapshot`:

```ts
  readonly mountPermission?: MountPermission;
  readonly dockerWorkspaceVolume?: DockerWorkspaceVolume | null;
```

```ts
    mountPermission: options.mountPermission ?? { allowed: false, reason: "not granted" },
    dockerWorkspaceVolume: options.dockerWorkspaceVolume ?? null,
```

If an existing assertion compares a whole saved state, add the two `null` fields to its expected value.

- [ ] **Step 12: Verify**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass

- [ ] **Step 13: Commit**

```bash
git add package.json src/runtime-security test/runtime-security
git commit -m "Record the workspace directory identity and Docker workspace volume (#24)"
```
