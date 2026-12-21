# Task 01: Correct stale wording in a test header and ADR 0006

**Objective:** Make the header comment of the Docker builder proxy test and ADR 0006's rollback
sentence say where provisioning and its list trigger actually live. Findings F2 and F3.

**Dependencies:** none.

## Files

- Modify: `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
  (line 14)
- Modify: `docs/adr/0006-provision-docker-builder-on-container-list.md` (last bullet under
  `## Consequences`)

## Steps

- [x] **Step 1: Fix the test header comment (F2).**

  In `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`,
  replace this line (line 14, the first comment after the imports):

  ```ts
  /** The Docker daemon proxy's handling of an agent's Docker builder: provisioning on inspect and exec activity. */
  ```

  with:

  ```ts
  /** The Docker daemon proxy's handling of an agent's Docker builder: provisioning on inspect and container list, and exec activity. */
  ```

  Prettier does not wrap comments, so the line stays on one line.

- [x] **Step 2: Fix the ADR rollback sentence (F3).**

  In `docs/adr/0006-provision-docker-builder-on-container-list.md`, the last bullet under
  `## Consequences` reads:

  ```markdown
  - Rollback is reverting the relay list trigger and the `Created` field. Builders already
    created are ordinary Agent Docker objects and are removed on archive as today.
  ```

  Replace it with:

  ```markdown
  - Rollback is reverting the container-list branch of the provisioning step and the `Created`
    field. Builders already created are ordinary Agent Docker objects and are removed on archive as
    today.
  ```

  The trigger lives in
  `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`
  (`isProvisioningTrigger`); the relay only calls that step.

- [x] **Step 3: Format and typecheck.**

  Run: `pnpm run format:check`
  Expected: exits 0, no file reported. If Prettier reports either edited file, run
  `pnpm run format` and re-check.

  Run: `pnpm run typecheck`
  Expected: exits 0.

- [x] **Step 4: Commit.**

  ```bash
  git add test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts docs/adr/0006-provision-docker-builder-on-container-list.md
  git commit -m "docs: correct stale list-trigger wording in the builder proxy test and ADR 0006"
  ```

  Do not add a `Co-Authored-By` line.

## Expected outcome

Only the two wording changes appear in the diff; no behavior changes.
