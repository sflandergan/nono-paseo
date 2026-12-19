# Task 02 — Delete redundant Docker builder tests

**Objective:** Remove five tests that only repeat behavior a lower layer or a system-level test
already proves, so each Docker builder behavior has one clear test.

**Feedback:** 4989048187, 4989050307, 4989060034, 4989066087.

## Context and why each test goes

Archiving an agent stops its proxy, then `removal.remove` calls `forgetAgent` first, then
force-removes every recorded container (including the Docker builder) and deletes the buildx
directory. The outcome is proven in `test/runtime-security/docker-access/docker-access.test.ts` by
`"archiving an agent removes its Docker builder with its other containers and deletes its buildx directory"`
and
`"archiving an agent while its Docker builder is being provisioned removes the builder and its file"`.

In `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts` delete:

1. `"an exec connection into the Docker builder keeps it running until the connection closes"`:
   repeated by `docker-builder-idle-watchdog.test.ts` (open connection keeps it running; stops
   one idle time after the last close) and by the proxy-level
   `"an exec stream into the Docker builder keeps it running and its close lets it stop when idle"`
   in `docker-builder-proxy.test.ts`.
2. `"an archived agent's running Docker builder is not stopped once its idle watchdog is stopped"`:
   an internal detail (the countdown stops because removal takes over); the outcome is the archive
   test above.
3. `"forgetting an agent waits for its provisioning and leaves no idle countdown"`: the waiting is
   proven by the archive-during-provisioning test above (it would fail if `forgetAgent` did not
   wait, because the container would be created after removal listed it).

In `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts` delete:

4. `"starting a container named like the Docker builder does not create it"`: only an inspect
   provisions the Docker builder; the trigger boundary is covered by
   `"inspecting the agent's Docker builder by name creates, records, and starts it before the inspect is answered"`
   and `"inspecting another container does not create a Docker builder"`. Any other request that
   names the builder is handled by the ordinary request policy.
5. `"an exec stream into another container does not keep the Docker builder running"`: it passes
   with or without the relay's explicit builder check, because `watchExecConnection` also returns
   `null` for another container. The behavior is proven at the lowest layer by
   `"an exec connection into any other container is not Docker builder activity"` in
   `docker-builders.test.ts`, which stays.

## Files

- Test: `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`

## Steps

- [x] **Delete** the five tests above, nothing else.
- [x] **Remove what becomes unused** in those files only: imports, the `stops` helper, the
  `createAgentContainer`, `openRawConnection`, `rawRequest`, `textUntil`, or `UPGRADE_HEADERS`
  imports, and so on. Do not touch `fake-docker-daemon.ts`: `holdCreates` and `releaseCreates` are
  still used by `docker-access.test.ts`.
- [x] **Run**
  `node --test test/runtime-security/docker-access/docker-builder/docker-builders.test.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts test/runtime-security/docker-access/docker-access.test.ts`
  and `pnpm run typecheck`. Expected: all pass.
- [x] **Commit:** `Remove Docker builder tests that repeat behavior proven at a lower or system layer`.
