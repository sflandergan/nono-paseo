# Task 2: Saved agent file

**Objective:** Let one module own the format of the file that keeps an agent's Docker objects (F15, F19).

**Dependencies:** task 1 (`src/runtime-security/json-object.ts` exports `isJsonObject`).

**Files** (under `src/runtime-security/docker-access/` unless stated)

- Create: `saved-agent-docker-objects.ts`
- Modify: `agent-docker-objects-file.ts`, `docker-workspace-mounts/workspace-directory-identity.ts`, `docker-workspace-mounts/docker-workspace-volume.ts`
- Test: `test/runtime-security/docker-access/agent-docker-objects-file.test.ts`, `test/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.test.ts`

Behaviour does not change. `parseContainerId`, `parseNetworkId`, `parseVolumeName`, and `parseAbsolutePath` stay where they are, because Docker requests and replies use them too.

## Steps

- [ ] In `workspace-directory-identity.test.ts`, delete the test "a saved identity with a relative path is ignored" and its import. Add its replacement to `agent-docker-objects-file.test.ts`, which already defines the fixture and constants used here:

```ts
test("a saved workspace directory identity with a relative path is ignored", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    const stored = {
      agentId: "agent-1",
      containers: [CONTAINER_ID],
      networks: [],
      volumes: [],
      workspaceDirectoryIdentity: { realPath: "workspace", device: "1", inode: "2" },
    };
    await writeFile(
      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
      JSON.stringify(stored),
      "utf8",
    );
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(objects.containers(), [CONTAINER_ID]);
    assert.equal(objects.workspaceDirectoryIdentity(), null);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] Run `node --test test/runtime-security/docker-access/agent-docker-objects-file.test.ts`. It passes: this protects the refactoring.
- [ ] Create `saved-agent-docker-objects.ts`:

```ts
import { parseAbsolutePath } from "../absolute-path.ts";
import { agentIdFrom, type AgentId } from "../agent-id.ts";
import { isJsonObject } from "../json-object.ts";
import type { AgentDockerObjectsState } from "./agent-docker-objects.ts";
import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
import type { DockerWorkspaceVolume } from "./docker-workspace-mounts/docker-workspace-volume.ts";
import type { WorkspaceDirectoryIdentity } from "./docker-workspace-mounts/workspace-directory-identity.ts";
import { parseVolumeName } from "./volume-name.ts";

/** The format of the file that keeps one agent's Docker objects. */

/**
 * Parses the file's text; `null` when it is not usable. Records added later than the lists are
 * `null` or zero when they are missing or invalid, so older files stay valid.
 */
export function parseSavedAgentDockerObjects(text: string): AgentDockerObjectsState | null {
  const savedState = parseJson(text);
  if (!isJsonObject(savedState)) return null;
  const agentId = parseAgentId(savedState["agentId"]);
  const containers = parseList(savedState["containers"], parseContainerId);
  const networks = parseList(savedState["networks"], parseNetworkId);
  const volumes = parseList(savedState["volumes"], parseVolumeName);
  if (agentId === null || containers === null || networks === null || volumes === null) return null;
  return {
    agentId,
    containers,
    networks,
    volumes,
    anonymousVolumeCount: parseCount(savedState["anonymousVolumeCount"]),
    dockerBuilder: parseContainerId(savedState["dockerBuilder"]),
    workspaceDirectoryIdentity: parseIdentity(savedState["workspaceDirectoryIdentity"]),
    dockerWorkspaceVolume: parseWorkspaceVolume(savedState["dockerWorkspaceVolume"]),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseAgentId(savedId: unknown): AgentId | null {
  return typeof savedId === "string" && savedId !== "" ? agentIdFrom(savedId) : null;
}

function parseList<T>(savedList: unknown, parse: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(savedList)) return null;
  const entries: T[] = [];
  for (const entry of savedList) {
    const parsed = parse(entry);
    if (parsed === null) return null;
    entries.push(parsed);
  }
  return entries;
}

function parseCount(savedCount: unknown): number {
  return typeof savedCount === "number" && Number.isSafeInteger(savedCount) && savedCount >= 0
    ? savedCount
    : 0;
}

function parseIdentity(savedIdentity: unknown): WorkspaceDirectoryIdentity | null {
  if (!isJsonObject(savedIdentity)) return null;
  const realPath = parseAbsolutePath(savedIdentity["realPath"]);
  const device = savedIdentity["device"];
  const inode = savedIdentity["inode"];
  return realPath !== null && typeof device === "string" && typeof inode === "string"
    ? { realPath, device, inode }
    : null;
}

function parseWorkspaceVolume(savedVolume: unknown): DockerWorkspaceVolume | null {
  if (!isJsonObject(savedVolume)) return null;
  const name = parseVolumeName(savedVolume["name"]);
  const workspaceDirectory = parseAbsolutePath(savedVolume["workspaceDirectory"]);
  return name !== null && workspaceDirectory !== null ? { name, workspaceDirectory } : null;
}
```

- [ ] In `agent-docker-objects-file.ts`, delete `parseState`, `parseAgentId`, and `parseList`, call `parseSavedAgentDockerObjects(text)` in `readState` and `listAgentIds`, and drop the unused imports. `emptyState` stays.
- [ ] Delete `parseWorkspaceDirectoryIdentity` from `workspace-directory-identity.ts` and `parseDockerWorkspaceVolume` from `docker-workspace-volume.ts`, with their unused imports.
- [ ] Verify: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`. All exit 0. `grep -n "JSON.parse" src/runtime-security/docker-access/agent-docker-objects-file.ts` prints nothing.
- [ ] Commit the changed files:

```text
Keep the format of an agent's Docker objects file in one module (#24)
```
