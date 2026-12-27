# Task 06: Strengthen channel limit tests

**Objective:** The Docker image mirror channel tests clearly state their intent and prove unread-answer backpressure, the 64-request concurrency limit, and closing while waiting.

**Depends on:** None

**Files:**
- Test: `test/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.test.ts` — rename and strengthen the four channel limit tests

**Declarations:** None

**Flow:**

1. Rename the test at line 83 to `a Docker builder that never reads its answers stops the plugin from reading more image requests`; keep the 100,000-request setup and the bounded assertion, and state in a comment that 100,000 answers exceed the socket buffers so the provider call count stops far below them.
2. Rename the test at line 98 to `image requests held back while answers are unread are all answered after the Docker builder resumes reading`. After `waitUntilStable`, capture `const heldBack = provided` and assert `heldBack > 0` and `heldBack < MANY_REQUESTS / 5` before calling `resumeReadingAnswers()`, so an implementation that reads all requests into memory fails; then resume and assert every one of the 100,000 answers equals `EXPECTED_ANSWER`.
3. Replace the test at line 115 with `the plugin runs at most 64 image requests in parallel`. Call `daemon.mirror.ask(IMAGE)` 65 times to create 65 answer promises. Use a provider that increments `active`, records `maxActive`, and pushes a resolver that decrements `active` and resolves the image ID into a `resolvers` array. Wait with `eventually(() => resolvers.length === 64, "64 image requests to start")`, then assert `resolvers.length === 64` and `maxActive === 64`. Resolve `resolvers[0]` with an explicit non-optional check, wait for `resolvers.length === 65`, assert `maxActive === 64`, resolve every remaining resolver, then `await Promise.all(answers)` and assert every answer is `ready ${COPY_NAME}`. Do not use `sendRaw`, `requestLines`, a fixed `setTimeout`, or optional chaining in this test.
4. Rename the test at line 131 to `closing a channel while its request loop waits for unread answers marks it closed`; after `dropChannels`, wait for `!channel.isOpen()` and `daemon.mirror.openChannels === 0`.

**Test scenarios:**

`docker-image-mirror-channel.test.ts`
- a Docker builder that never reads its answers stops the plugin from reading more image requests
- image requests held back while answers are unread are all answered after the Docker builder resumes reading
- the plugin runs at most 64 image requests in parallel
- closing a channel while its request loop waits for unread answers marks it closed

**Constraints:**
- No production code changes.
- Keep the 100,000-request pressure tests so the backpressure scenario still exceeds socket buffers.
- Resolve all provider promises before a test ends so no pending work leaks into cleanup.
- The concurrency test must fail if the 64-request limit is removed or increased, and pass only when the 65th starts after one of the first 64 is answered.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.test.ts` — all four scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `test: strengthen Docker image mirror channel limit tests (#52)`
