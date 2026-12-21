# Task 05 — Retry a failed directory removal from the agent's file

## Objective

Keep the invariant "an agent with a buildx or Docker client configuration directory has a
Docker-objects file": an opening saves the agent's file before preparing its directories, and
archiving keeps the file when a directory removal fails, so the existing plugin-start clean-up
of archived agents retries the removal.

Findings: F2, D4 (operator chose option A). No PR thread.

## Context (verified)

- The agent's file `<PASEO_HOME>/nono-paseo/docker/agents/<key>.json` is only written when a
  Docker object is first saved (`agent-docker-objects-file.ts:37-40`); `getOrCreate` alone does
  not write it. Its directories `agents/<key>/buildx/` and `agents/<key>/docker-config/` are
  created at every opening (`docker-access.ts:116-134`).
- Archive (`agent-docker-objects-removal.ts:54-74`) removes both directories, logging failures,
  then always calls `files.delete(agentId)`; the comments at `:76` and `:86` wrongly say a
  failure "leaves the file to retry from".
- Plugin-start clean-up (`archived-agent-clean-up.ts:70-81`) calls `removal.remove(agentId)` for
  every archived or missing agent that has a file.

## Files

- Modify: `src/runtime-security/docker-access/agent-docker-objects.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-removal.ts`
- Modify test: `test/runtime-security/docker-access/docker-access.test.ts`
- Modify test (if `AgentDockerObjects` fakes exist): `test/runtime-security/docker-access/agent-docker-objects.test.ts`

## Dependencies

None functionally; run after Tasks 01–04 so `docker-access.test.ts` edits stay serial.

## Interfaces

- `AgentDockerObjects` gains:
  ```ts
  /** Saves the current state even when nothing changed; resolves when saved. Never rejects. */
  saveState(): Promise<void>;
  ```
  implemented in `createAgentDockerObjects` as `return save(snapshotOf(objects))`. Update any
  test fake implementing the interface.
- `createDockerAccess().openAgent`: after `proxyRegistry.open(agentId)` returns a proxy and before
  the `Promise.all` that sets up the buildx builder definition and the Docker client
  configuration directory, `await (await (await loadAgentDockerObjectsFiles()).getOrCreate(agentId)).saveState()`
  (extract a small private helper `saveAgentFile(agentId)` for readability). A failed save is
  already logged by the save queue; the opening continues.
- `createAgentDockerObjectsRemoval`: `removeBuildxDirectoryOf` and
  `removeDockerClientConfigurationDirectoryOf` return `Promise<boolean>` (true when removed or
  already gone, false after logging the failure). `remove` deletes the file only when both
  return true. Warning texts change from `…; it stays on disk` to
  `…; it stays on disk and the next plugin start retries`. Replace the two comments with
  "Returns whether the directory is gone; on failure the agent's file stays so the plugin-start
  clean-up retries." Update the module and `AgentDockerObjectsRemoval.remove` doc comments: "a
  directory that cannot be removed is reported and keeps the agent's file for the next plugin
  start".
- Update the `DockerAccess.openAgent` doc comment to say the opening saves the agent's file
  before preparing its directories.

## Steps

- [ ] **Step 1: Failing tests** in `docker-access.test.ts` (exact names):
  - `opening an agent that never created a Docker object saves its file before preparing its directories`
    — open `agent-1` with no seeded objects; assert `agentFiles(fixture).agentsWithFiles()`
    contains `agent-1` and both directories exist.
  - `archiving an agent keeps its file when its Docker client configuration directory cannot be removed`
    — open; `chmod(agents/<key>, 0o500)` (use `agentPathKeyFor`), archive, restore `0o700` in
    `t.after`; assert the file is still listed and a warning contains
    `the next plugin start retries`. Skip with `t.skip("root ignores directory permissions")`
    when `process.getuid?.() === 0`.
  - `the plugin-start clean-up removes the directories an earlier archive could not remove`
    — continue from the previous state with permissions restored, run the plugin-start clean-up
    with the agent reported archived (follow the pattern of the test at
    `docker-access.test.ts:565`); assert both directories and the file are gone.
  Run `node --test test/runtime-security/docker-access/docker-access.test.ts`; expect the three
  to fail.
- [ ] **Step 2: Implement** per Interfaces. Re-run; all tests in the file pass, including
  `archiving an agent that never created a Docker object still deletes its buildx directory`
  and `plugin cleanup closes every proxy and keeps every agent's Docker objects`.
- [ ] **Step 3: Verify.** `pnpm run format`, `pnpm run typecheck`, `pnpm test`.
- [ ] **Step 4: Commit:**
  `Keep an archived agent's file until its directories are removed so plugin start retries (#40)`
