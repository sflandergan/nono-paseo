# 06 — Agent Docker objects file

**Objective:** The file module's names say what its members do, and reading or listing never
creates anything on disk.

**Branch:** `feature/14-docker-access`.

**Findings:** F7 (threads 4906519781, 4906530097, 4906537490, 4906542418).

**Dependencies:** tasks 01–05.

**Files (modify):**
- `src/runtime-security/docker-access/agent-docker-objects-file.ts`
- `src/runtime-security/docker-access/docker-access.ts` (caller of `load`)
- `test/runtime-security/docker-access/agent-docker-objects-file.test.ts`
- `test/runtime-security/docker-access/docker-access.test.ts`,
  `test/runtime-security/docker-access/docker-daemon-proxy.test.ts` (callers of `load`)

## The defects (operator threads)

- `loadsInProgress` (`:41`) is not a set of loads in progress: entries stay for the life of the
  process. It is the cache of each agent's Docker objects. Name it `cachedAgentDockerObjects`
  (operator suggested `cachedAgentStates`; `state` is a banned grouping name under the merged
  guidelines, decision D7).
- `load` (`:44`) returns the cached instance or creates one: name it `getOrCreate`. Update the
  interface doc and `AgentDockerObjectsFiles`.
- `readState` (`:63-69`) creates the directory before reading; `listAgentIds` (`:85-89`) creates
  it before listing. A read or list must not write.

Unchanged by operator decision D1: an unreadable or mismatched file still loads as empty with a
warning.

## Design

- Rename as above.
- Create the directory (mode 0700, recursive) only in `writeStateAtomically`, before writing the
  temporary file.
- `readState`: a missing directory is the same as a missing file (empty state, no warning).
- `listAgentIds`: when `readdir` fails with `ENOENT`, return `[]`; other errors propagate.

## Steps

- [ ] **Step 1: Failing tests** in `agent-docker-objects-file.test.ts`:
  - "listing agents in a fresh Paseo home creates no directory": `agentsWithFiles()` returns `[]`
    and `<home>/nono-paseo` does not exist afterwards.
  - "getting an agent's Docker objects in a fresh Paseo home creates no directory until a change":
    `getOrCreate` returns empty objects and the directory does not exist; after `add(...)` the
    file exists with mode 0600 inside a 0700 directory.
  Run `pnpm test`; they fail.

- [ ] **Step 2: Implement**, updating every caller of `load`
  (`grep -rn "\.load(" src test --include=*.ts`).

- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0.

- [ ] **Step 4: Commit.**
  ```bash
  git commit -m "refactor: name the agent Docker objects cache and keep its reads side-effect free" \
    -m "The cache was named like a set of pending loads and its load created objects, while reading and listing created the directory. Only a save creates the directory now."
  ```
