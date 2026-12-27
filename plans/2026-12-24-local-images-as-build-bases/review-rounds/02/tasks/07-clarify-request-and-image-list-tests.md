# Task 07: Clarify request validation and image-list tests

**Objective:** Malformed-request tests avoid unobserved side effects and prove invalid names never reach the daemon; the image-list test title and assertion state its behavior.

**Depends on:** Task 01 (`docker-image-mirror.test.ts` edits)

**Files:**
- Test: `test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts` — replace the side-effect test at line 126
- Test: `test/runtime-security/docker-access/docker-image-lookup.test.ts` — rename and tighten the “2 names” test at line 59

**Declarations:** None

**Flow:**

1. In `docker-image-mirror.test.ts`, replace the test at line 126 with `an invalid or overlong image name is answered not found without asking the daemon`. Open the channel with a provider that counts calls, record the daemon's received request count after `createChannel`/setup, then ask for `../../etc/passwd`, `docker.io/library/app:dev;id`, and `"a".repeat(600)`. Assert each answer is `not found`, the provider was called zero times, and `daemon.received` has no new image lookup or export request after the baseline.
2. Add `malformed request lines and a line longer than 1,024 characters are ignored while the next request is served`: add `APP` to the daemon, `ensureReady()`, send raw lines `no request number`, `7`, `12345678901 ${APP}`, and `8 ${"a".repeat(5_000)}`, then await `daemon.mirror.ask(APP)` and assert it returns `ready ${OLD_COPY}` and the copy is recorded. Do not use an unawaited side effect that the test never checks.
3. In `docker-image-lookup.test.ts`, rename the test at line 59 to `listing the daemon's images maps both tags of an image to its ID and omits an image with no tags`. Replace the separate size/get/has assertions with `assert.deepEqual(images, new Map([[first, namedId], [second, namedId]]))`, keeping the setup that removes the last tag to simulate an untagged image.

**Test scenarios:**

`docker-image-mirror.test.ts`
- an invalid or overlong image name is answered not found without asking the daemon
- malformed request lines and a line longer than 1,024 characters are ignored while the next request is served

`docker-image-lookup.test.ts`
- listing the daemon's images maps both tags of an image to its ID and omits an image with no tags

**Constraints:**
- No production code changes.
- Check the daemon request log, not only `/images/get`, so invalid names reaching an image lookup would fail the test.
- Keep the 512-character name limit covered separately from the 1,024-character line limit: the 600-character name is answered `not found`, while the 5,000-character line is ignored.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts test/runtime-security/docker-access/docker-image-lookup.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `test: clarify request validation and image list tests (#52)`
