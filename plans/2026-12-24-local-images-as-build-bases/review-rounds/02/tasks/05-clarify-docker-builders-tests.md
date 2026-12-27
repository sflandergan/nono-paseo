# Task 05: Clarify Docker builders channel tests

**Objective:** The plugin-close mirror-channel test clearly covers closing versus not reopening, and the restart-postponement test names its open exec connection and new registry host.

**Depends on:** None

**Files:**
- Test: `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts` — split the plugin-close test and rename the restart-postponement test

**Declarations:** None

**Flow:**

1. Replace the plugin-close test at line 180 with two tests. The first, `closing the plugin closes the open Docker image mirror channel`, opens a channel with `builder.ensureReadyForBuild()`, calls `builders.close()`, and waits for `daemon.mirror.openChannels === 0`.
2. The second, `a build after the plugin closes does not reopen the Docker image mirror channel`, does the same setup and close, then calls `builder.ensureReadyForBuild()` and asserts both `daemon.mirror.channelsOpened === 1` and `daemon.mirror.openChannels === 0`, proving the later build neither opened nor leaked another channel.
3. Rename the test at line 190 to `a Docker builder with an open agent exec connection postpones the restart for a new Docker registry host until it closes`; keep the existing setup and assertions that `configuredHosts` stays empty while the exec connection is open and lists `ghcr.io` only after release.

**Test scenarios:**

`docker-builders.test.ts`
- closing the plugin closes the open Docker image mirror channel
- a build after the plugin closes does not reopen the Docker image mirror channel
- a Docker builder with an open agent exec connection postpones the restart for a new Docker registry host until it closes

**Constraints:**
- No production code changes.
- Keep the existing `idleMs: 5_000` setup for the restart-postponement test so the idle stop does not interfere.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-builders.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `test: clarify Docker builder mirror lifecycle tests (#52)`
