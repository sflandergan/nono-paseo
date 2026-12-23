# Task 01 — Extract atomic file writing

**Objective:** Extract the agent Docker objects file's private same-directory replacement into a shared infrastructure module, adding collision-proof temporary names and failure cleanup without changing Docker object persistence behavior.

**Files:**
- Create: `src/runtime-security/atomic-file.ts`
- Create: `test/runtime-security/atomic-file.test.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-file.ts`
- Test: `test/runtime-security/docker-access/agent-docker-objects-file.test.ts` (unchanged regression suite)

**Dependencies:** None.

**Interfaces:**
- Consumes: existing `AbsolutePath` and `parseAbsolutePath` from `src/runtime-security/absolute-path.ts`; existing `AgentDockerObjectsState` persistence and save queue.
- Produces:
  - `atomicFilePath(path: string): AbsolutePath` — validates a not-yet-created absolute file destination.
  - `writeFileAtomically(path: AbsolutePath, contents: string): Promise<void>` — creates or repairs the plugin-owned parent directory to mode `0700`, writes a unique same-directory temporary file mode `0600` with `wx`, renames it over `path`, and removes the temporary file on write or rename failure.
  - Later tasks call both functions for `opencode-playwright.json`; no Docker save signature changes.

## Constraints

- Keep the existing agent Docker objects file path, JSON representation, save queue, warning behavior, directory mode `0700`, and file mode `0600`.
- A failed replacement must not leave a temporary file. If both the operation and cleanup fail, preserve both errors with `AggregateError` rather than swallowing either.
- Exported paths use the existing `AbsolutePath` value object, not a plain path string.
- Add no dependency.

- [ ] **Step 1: Write failing tests for private replacement and failure cleanup**

Create `test/runtime-security/atomic-file.test.ts` with exactly this test coverage:

```ts
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  atomicFilePath,
  writeFileAtomically,
} from "../../src/runtime-security/atomic-file.ts";

/** Private atomic replacement of runtime files, including cleanup after a failed rename. */

async function createFixture(t: TestContext): Promise<string> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "atomic-file-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("replacing private/records.json leaves complete JSON and mode 0600, repairs its mode 0755 directory to 0700, and leaves no temporary file", async (t) => {
  const root = await createFixture(t);
  const path = atomicFilePath(join(root, "private", "records.json"));
  await mkdir(join(root, "private"), { mode: 0o755 });
  await chmod(join(root, "private"), 0o755);

  await writeFileAtomically(path, '{"revision":1}\n');
  await writeFileAtomically(path, '{"revision":2}\n');

  assert.equal(await readFile(path, "utf8"), '{"revision":2}\n');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(join(root, "private"))).mode & 0o777, 0o700);
  assert.deepEqual(await readdir(join(root, "private")), ["records.json"]);
});

test("a failed replacement of records.json removes its temporary file", async (t) => {
  const root = await createFixture(t);
  const path = atomicFilePath(join(root, "records.json"));
  await mkdir(path);

  await assert.rejects(writeFileAtomically(path, '{"revision":1}\n'));
  assert.deepEqual(await readdir(root), ["records.json"]);
});
```

The second test deliberately makes the destination a directory: the temporary write succeeds, the rename fails, and the only remaining entry must be that destination directory.

- [ ] **Step 2: Run the new test and verify it fails**

Run:

```bash
node --test test/runtime-security/atomic-file.test.ts
```

Expected: FAIL because `src/runtime-security/atomic-file.ts` does not exist.

- [ ] **Step 3: Implement the shared atomic writer**

Create `src/runtime-security/atomic-file.ts`:

```ts
import { randomUUID } from "node:crypto";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { type AbsolutePath, parseAbsolutePath } from "./absolute-path.ts";

/** Replaces an absolute file destination through a private, unique same-directory temporary file. */

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

/** Validates an absolute destination that need not exist yet. */
export function atomicFilePath(path: string): AbsolutePath {
  const absolutePath = parseAbsolutePath(path);
  if (absolutePath === null) {
    throw new Error(`The atomic file destination "${path}" is not an absolute path.`);
  }
  return absolutePath;
}

/**
 * Writes the complete contents to a unique mode-0600 temporary file beside `path`, then renames it.
 * Missing parent directories are created mode 0700 and an existing plugin-owned parent is repaired
 * to that mode. A failed write or rename removes its temporary file; concurrent callers cannot
 * share a temporary path or observe a partially written destination.
 */
export async function writeFileAtomically(path: AbsolutePath, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: DIRECTORY_MODE });
  await chmod(dirname(path), DIRECTORY_MODE);
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, {
      encoding: "utf8",
      mode: FILE_MODE,
      flag: "wx",
    });
    await rename(temporaryPath, path);
  } catch (error) {
    try {
      await rm(temporaryPath, { force: true });
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        `Could not remove "${temporaryPath}" after failing to replace "${path}".`,
      );
    }
    throw error;
  }
}
```

- [ ] **Step 4: Move agent Docker objects persistence onto the shared writer**

In `src/runtime-security/docker-access/agent-docker-objects-file.ts`:

1. Replace the `node:fs/promises` import so only `readFile`, `readdir`, and `rm` come from it.
2. Add these imports:

```ts
import { atomicFilePath, writeFileAtomically } from "../atomic-file.ts";
import type { AbsolutePath } from "../absolute-path.ts";
```

3. Delete `DIRECTORY_MODE`, `FILE_MODE`, and the entire private `writeStateAtomically` function.
4. Change `fileOf` and the `getOrCreate` save-queue construction to:

```ts
const fileOf = (agentId: AgentId): AbsolutePath =>
  atomicFilePath(join(directory, `${agentPathKeyFor(agentId)}.json`));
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
git add src/runtime-security/atomic-file.ts src/runtime-security/docker-access/agent-docker-objects-file.ts test/runtime-security/atomic-file.test.ts
git commit -m "refactor: share private atomic file replacement (#48)"
```

Expected: formatting changes no behavior, both tests and typecheck pass, and the commit contains only the three owned files.
