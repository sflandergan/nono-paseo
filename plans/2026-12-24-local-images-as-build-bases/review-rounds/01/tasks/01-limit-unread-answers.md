# Task 01: Limit unread answers on the mirror channel

**Objective:** A Docker builder cannot make the plugin hold unlimited answers or requests.

**Depends on:** None

**Files:**
- Modify: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts` — reads requests and writes answers
- Modify: `test/runtime-security/docker-access/fake-docker-image-mirror.ts` — can stop and resume reading answers
- Test: `test/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.test.ts` (create)

**Declarations:**

```ts
/** How many image requests of one channel are handled at the same time. */
const MAX_CONCURRENT_REQUESTS = 64;

/** Private. */
function answerDockerImageRequests(exec: DockerBuilderExec, provideImage: DockerImageProvider): Promise<void>;
```

**Flow:**

```text
Request line from the Docker image mirror
└─► answerDockerImageRequests(exec, provideImage) (modified)
    ├─► parseDockerImageRequest(line) → DockerImageRequest | null
    ├─► DockerImageProvider(name) → DockerImageId | null
    └─▷ [Docker builder] answer line → whether the input must drain first
```

1. `answerDockerImageRequests`: takes the next line only while fewer than 64 requests are in progress and the input does not need to drain. A request is in progress until its answer was handed to the input.
2. `answerDockerImageRequests`: when a write reports that the input is full, no further line is read until the input drains. Requests already in progress still finish, so at most 64 more answers are queued.
3. `answerDockerImageRequests`: requests that wait stay in the connection, not in the plugin's memory. They are read and answered later; none is dropped.
4. `answerDockerImageRequests`: a channel that closes while it waits for a free place or for the drain ends the function, so `isOpen()` becomes false and the next build opens a new channel.

**Test scenarios:**

`docker-image-mirror-channel.test.ts`
- a Docker builder that never reads its answers stops being asked for more requests
- requests held back while answers were unread are answered once the Docker builder reads again
- a 65th request waits until one of 64 running requests is answered
- a channel closed while it waits for unread answers reports that it is not open

**Constraints:**
- The first and third scenario must fail before the fix.
- For the first scenario, send enough requests that their answers exceed the socket buffers, such as 100,000, and check that the number of `provideImage` calls stops growing well below that.
- Up to 64 requests stay independent: a slow copy does not delay other answers. The existing test in `docker-image-mirror.test.ts` keeps passing.
- Remove every `drain` and `close` listener after use, so a long-lived channel does not collect them.
- Update the function's comment: it now also states the limit and why it exists.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.test.ts test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `fix: limit unread answers on the Docker image mirror channel (#52)`
