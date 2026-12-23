# Task 01 — Extract atomic file writing

**Objective:** Extract the agent Docker objects file's private same-directory replacement into a shared infrastructure module, adding unique temporary names and cleanup after a failed write. What is saved, where, and with which permissions stays the same.

**Files:**
- Create: `src/runtime-security/atomic-file.ts`
- Create: `test/runtime-security/atomic-file.test.ts`
- Modify: `src/runtime-security/absolute-path.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-file.ts`
- Test: `test/runtime-security/docker-access/agent-docker-objects-file.test.ts` (unchanged regression suite)

**Dependencies:** None.

**Interfaces:**
- Consumes: existing `AbsolutePath` from `src/runtime-security/absolute-path.ts`; existing `AgentDockerObjectsState` persistence and save queue.
- Produces:
  - `joinAbsolutePath(base: AbsolutePath, ...segments: string[]): AbsolutePath` in `absolute-path.ts` — names a path below an absolute one, so callers keep the `AbsolutePath` type without re-validating.
  - `writeFileAtomically(path: AbsolutePath, contents: string): Promise<void>` — creates missing parent directories with mode `0700`, writes a unique mode-`0600` temporary file beside `path`, renames it over `path`, and removes the temporary file when the write or rename fails.
  - Task 02 calls both functions for `opencode-playwright.json`.

## Constraints

- Keep the existing agent Docker objects file path, JSON representation, save queue, warning behavior, directory mode `0700`, and file mode `0600`.
- A failed write must not leave a temporary file, and always rejects with the original write or rename error.
- Do not change the mode of a directory that already exists.
- Exported paths use the existing `AbsolutePath` value object, not a plain path string.
- Add no dependency.

- [ ] **Step 1: Write failing tests for the atomic writer**

Create `test/runtime-security/atomic-file.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { joinAbsolutePath } from "../../src/runtime-security/absolute-path.ts";
import { writeFileAtomically } from "../../src/runtime-security/atomic-file.ts";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../src/runtime-security/profile-application/directory-path.ts";

/** Private files that are replaced as a whole or not at all. */

async function createHome(t: TestContext): Promise<DirectoryPath> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "atomic-file-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return resolveDirectoryPath(root, "Paseo home directory");
}

test("a new file and the directory created for it are accessible only to their owner", async (t) => {
  const directory = joinAbsolutePath(await createHome(t), "private");
  const file = joinAbsolutePath(directory, "file.json");

  await writeFileAtomically(file, "contents");

  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
});

test("writing to an existing file replaces its contents", async (t) => {
  const file = joinAbsolutePath(await createHome(t), "file.json");
  await writeFileAtomically(file, "a longer first version");

  await writeFileAtomically(file, "second");

  assert.equal(await readFile(file, "utf8"), "second");
});

test("a write that cannot replace its destination fails and leaves no temporary file", async (t) => {
  const home = await createHome(t);
  const occupiedByDirectory = joinAbsolutePath(home, "file.json");
  await mkdir(occupiedByDirectory);

  await assert.rejects(writeFileAtomically(occupiedByDirectory, "contents"));

  assert.deepEqual(await readdir(home), ["file.json"]);
});

test("concurrent writes to one file leave one complete version and no temporary files", async (t) => {
  const home = await createHome(t);
  const file = joinAbsolutePath(home, "file.json");
  const versions = ["a", "b", "c"].map((letter) => letter.repeat(100_000));

  await Promise.all(versions.map((version) => writeFileAtomically(file, version)));

  assert.ok(versions.includes(await readFile(file, "utf8")));
  assert.deepEqual(await readdir(home), ["file.json"]);
});
```

- [ ] **Step 2: Run the new test and verify it fails**

Run:

```bash
node --test test/runtime-security/atomic-file.test.ts
```

Expected: FAIL because `atomic-file.ts` and `joinAbsolutePath` do not exist.

- [ ] **Step 3: Implement the shared atomic writer**

In `src/runtime-security/absolute-path.ts`, add `join` to the `node:path` import and add after `parseAbsolutePath`:

```ts
/** Names a path below an absolute one; it need not exist. */
export function joinAbsolutePath(base: AbsolutePath, ...segments: string[]): AbsolutePath {
  return resolve(join(base, ...segments)) as AbsolutePath;
}
```

Create `src/runtime-security/atomic-file.ts`:

```ts
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AbsolutePath } from "./absolute-path.ts";

/** Replaces a private file as a whole, through a temporary file in the same directory. */

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

/**
 * Creates missing parent directories mode 0700 and the file mode 0600. Readers and concurrent
 * writers never see a partial file, and a failed write removes its temporary file.
 */
export async function writeFileAtomically(path: AbsolutePath, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: DIRECTORY_MODE });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { encoding: "utf8", mode: FILE_MODE, flag: "wx" });
    await rename(temporaryPath, path);
  } catch (error) {
    // The write error explains the failure; a clean-up error must not replace it.
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}
```

- [ ] **Step 4: Move agent Docker objects persistence onto the shared writer**

In `src/runtime-security/docker-access/agent-docker-objects-file.ts`:

1. Replace the `node:fs/promises` import so only `readFile`, `readdir`, and `rm` come from it.
2. Add these imports:

```ts
import { type AbsolutePath, joinAbsolutePath } from "../absolute-path.ts";
import { writeFileAtomically } from "../atomic-file.ts";
```

3. Delete `DIRECTORY_MODE`, `FILE_MODE`, and the entire private `writeStateAtomically` function.
   Keep the `join` import; `listAgentIds` still uses it.

4. Change `directory`, `fileOf`, and the `getOrCreate` save-queue construction to:

```ts
const directory = joinAbsolutePath(paseoHome, "nono-paseo", "docker", "agents");
const fileOf = (agentId: AgentId): AbsolutePath =>
  joinAbsolutePath(directory, `${agentPathKeyFor(agentId)}.json`);
```

```ts
const objectsForAgent = readState(path, agentId, logger).then((state) =>
  createAgentDockerObjects(state, saveQueue(path, logger)),
);
```

5. Replace `saveQueue` with this version; its public behavior and warning text remain unchanged:

```ts
function saveQueue(
  path: AbsolutePath,
  logger: DockerAccessLogger,
): (state: AgentDockerObjectsState) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (state) => {
    tail = tail
      .then(() => writeFileAtomically(path, `${JSON.stringify(state)}\n`))
      .catch((error: unknown) => {
        logger.warn(
          `nono-paseo: could not save the file that keeps an agent's Docker objects ${path}: ${describeError(error)}`,
        );
      });
    return tail;
  };
}
```

Leave `readState` accepting `string`; an `AbsolutePath` remains assignable to it. Leave every Docker object operation and all existing tests unchanged.

- [ ] **Step 5: Run focused tests and verify they pass**

Run:

```bash
node --test test/runtime-security/atomic-file.test.ts
node --test test/runtime-security/docker-access/agent-docker-objects-file.test.ts
pnpm run typecheck
```

Expected: both test files PASS, including the existing concurrent-save and failed-save recovery tests; typecheck exits 0.

- [ ] **Step 6: Format, re-run focused verification, and commit**

```bash
pnpm run format
node --test test/runtime-security/atomic-file.test.ts test/runtime-security/docker-access/agent-docker-objects-file.test.ts
pnpm run typecheck
git add src/runtime-security/absolute-path.ts src/runtime-security/atomic-file.ts src/runtime-security/docker-access/agent-docker-objects-file.ts test/runtime-security/atomic-file.test.ts
git commit -m "refactor: share private atomic file replacement (#48)"
```

Expected: formatting changes no behavior, both tests and typecheck pass, and the commit contains only the four owned files.
