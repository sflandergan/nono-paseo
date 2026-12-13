# 02 — Rename the module to Docker access

**Objective:** Docker access source and tests live under `docker-access/` instead of the undefined term `container-access`, with no behaviour change.

**Branch:** `feature/14-docker-access`.

**Findings:** F1 (module name), feedback U1a.

**Files:**
- Move: `src/runtime-security/container-access/` → `src/runtime-security/docker-access/` (all files)
- Move: `test/runtime-security/container-access/` → `test/runtime-security/docker-access/` (all files)
- Rename inside the moved directory: `container-access.ts` → `docker-access.ts`; test `container-access.test.ts` → `docker-access.test.ts`
- Modify: `src/index.server.ts` (import path), `package.json` (`test` script glob)

**Dependencies:** task 01.

## Steps

- [x] **Step 1: Move with history.**
  ```bash
  git mv src/runtime-security/container-access src/runtime-security/docker-access
  git mv test/runtime-security/container-access test/runtime-security/docker-access
  git mv src/runtime-security/docker-access/container-access.ts src/runtime-security/docker-access/docker-access.ts
  git mv test/runtime-security/docker-access/container-access.test.ts test/runtime-security/docker-access/docker-access.test.ts
  ```

- [x] **Step 2: Rename the lifecycle factory and its types.** In `docker-access.ts` rename
  `createContainerAccess` → `createDockerAccess`, `ContainerAccess` → `DockerAccess`,
  `ContainerAccessDeps` → `DockerAccessDependencies`. Update every importer.

- [x] **Step 3: Fix import paths.** Replace `container-access/` with `docker-access/` and
  `container-access.ts` with `docker-access.ts` in `src/index.server.ts`, every moved test, and
  `package.json` (`"test": "node --test test/runtime-security/profile-application/*.test.ts test/runtime-security/docker-access/*.test.ts"`).
  `grep -rn "container-access\|ContainerAccess\|createContainerAccess" src test package.json` prints nothing.
  (Docs are updated in task 10; historical files under `plans/` are not edited.)

- [x] **Step 4: Verify.** `pnpm run typecheck` exits 0. `pnpm test` exits 0 with the same test count as before the move.

- [x] **Step 5: Commit.**
  ```bash
  git add -A src test package.json
  git commit -m "refactor: name the Docker access module after its glossary term"
  ```
