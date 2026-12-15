# 13 — Documentation

**Objective:** The README says that `docker cp` works in both directions for the agent's own
containers, the plugin-removal paragraph says why it exists, and the feature map names the file
that saves agent Docker objects.

**Branch:** `feature/14-docker-access`.

**Findings:** F10, F11, F20 (low); operator decision D4. Threads 4935915801, 4935928285.

**Dependencies:** task 12. Documentation-only; no application checks.

**Files (modify):** `README.md`, `docs/features/docker-access.md`

## Changes

1. **`docker cp` (F10).** In "## Docker access", the "Works:" bullet (README:117-120 at
   `03f2248`) gains "copying files into and out of the agent's containers (`docker cp`)". The
   "Refused" bullet's parenthetical (README:121-123) shrinks to "host bind mounts of any kind,
   including the workspace (files reach containers through the build context or `docker cp`)".
   Routes: `container-archive-read` (GET/HEAD) and `container-archive-upload` (PUT) in
   `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts:52-59`,
   allowed on the agent's own containers only.
2. **Removing the plugin (F11, D4).** Replace the "Rollback:" lead-in (README:157) with a
   `### Removing the plugin` heading inside "## Docker access" and one opening sentence: "Removing
   or downgrading the plugin stops the Docker daemon proxy, but containers, networks, and volumes
   agents created stay in Docker." Keep the existing `docker rm`/`network rm`/`volume rm`
   commands, the anonymous-volume naming, and the agents-file directory sentence.

3. **Feature map (F20).** In `docs/features/docker-access.md` ("Main Packages and Entry Points",
   line 36 at `03f2248`), the entry "`agent-docker-objects.ts` — the agent Docker objects record
   saved across openings" becomes two entries: "`agent-docker-objects.ts` — an agent's Docker
   objects and the anonymous volume names it reserved" and "`agent-docker-objects-file.ts` — saves
   each agent's Docker objects under `<PASEO_HOME>/nono-paseo/docker/agents/` so they survive
   openings and plugin restarts". Check both descriptions against the files' header comments.

## Steps

- [ ] **Step 1: Edit** `README.md` per changes 1–2 and `docs/features/docker-access.md` per
  change 3.
- [ ] **Step 2: Check** that `grep -n "Rollback" README.md` prints nothing and the commands are
  unchanged (`git diff README.md`).
- [ ] **Step 3: Commit.**
  ```bash
  git add README.md docs/features/docker-access.md
  git commit -m "docs: say docker cp works and why leftover Docker objects need removal" \
    -m "docker cp appeared only inside the refused list, the rollback paragraph did not say what it was for, and the feature map omitted the file that saves agent Docker objects."
  ```
