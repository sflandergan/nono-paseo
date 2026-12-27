# Task 03: Prove the start script and its replacement

**Objective:** The tests fail when the start script lacks the Docker image mirror or BuildKit, and when a Docker builder with an outdated start script is kept.

**Depends on:** None

**Files:**
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`

**Declarations:** None

**Flow:**

```text
Docker builder is provisioned
├─► createDockerBuilderContainer(daemon, agentId) → created | name-conflict
│   └─▷ [Docker daemon] POST /containers/create (start script) → Id
└─► isCurrentDockerBuilder(state) → boolean
```

1. `createDockerBuilderContainer`: the existing creation test also checks the script in the request it received: it starts `serve.sh` through `nc` on the loopback address, and it ends by running `rootlesskit buildkitd --oci-worker-no-process-sandbox` with the mirror's configuration. Match these parts with text written in the test, not with constants from the source.
2. `isCurrentDockerBuilder`: a recorded Docker builder that starts with `sh -c` and another script is outdated. It is removed and created again with the current script.

**Test scenarios:**

`docker-builder-container.test.ts`
- the existing creation test, with the stronger assertions and its current name

`docker-builder-provisioner.test.ts`
- a recorded Docker builder with an outdated start script is replaced by one with the current script

**Constraints:**
- The production code is already correct, so both tests pass at once. Prove that they can fail: temporarily remove the mirror from the start script, then temporarily compare only the first two entries of the start command. Report both failures and restore the code.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts` — all scenarios pass and `git diff --stat src` is empty; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `test: prove the Docker builder's start script and its replacement (#52)`
