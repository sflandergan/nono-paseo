# Task 04: Split the Docker builder container test

**Objective:** The Docker builder container test is split into a focused create-request test and a focused start-script test, each with a shorter name.

**Depends on:** None

**Files:**
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts` — split the creation test at line 40

**Declarations:** None

**Flow:**

1. Keep a fixture setup using `startDaemon(t)` and `createBuilder(client)`. In the first test, assert the create request path (`/containers/create?name=${BUILDER_NAME}`), the exact create body (pinned image, `Entrypoint: ["sh", "-c"]`, `Cmd: [DOCKER_BUILDER_START_COMMAND[2]]`, owner label, security options), and the created container ID. Name it `the Docker builder container request uses the pinned image, sh -c entrypoint, owner label, and only seccomp and apparmor unconfined`.
2. In the second test, read `body.Cmd?.[0]` from the recorded create request and keep the literal assertions that the script exports `MIRROR_HOST="127.0.0.1"`, starts `nc ... serve.sh` on loopback, and ends with `exec rootlesskit buildkitd --oci-worker-no-process-sandbox --config "$MIRROR_DIRECTORY/buildkitd.toml"`. Name it `the Docker builder start script serves its Docker image mirror on loopback and runs rootless BuildKit using the mirror's configuration`.
3. Keep both assertions in the second test literal rather than importing script constants, so removing the mirror or BuildKit from the start script still fails.

**Test scenarios:**

`docker-builder-container.test.ts`
- the Docker builder container request uses the pinned image, sh -c entrypoint, owner label, and only seccomp and apparmor unconfined
- the Docker builder start script serves its Docker image mirror on loopback and runs rootless BuildKit using the mirror's configuration

**Constraints:**
- No production code changes.
- Preserve every existing assertion from the creation test; do not weaken the literal mirror or BuildKit checks.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts` — both scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `test: split the Docker builder container test (#52)`
