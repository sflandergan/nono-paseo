# Task 02: Rename the channel wait state

**Objective:** The channel request-loop wait state and its helper say what they are instead of “channel room”.

**Depends on:** None

**Files:**
- Modify: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts` — rename the private wait interface and helper

**Declarations:**

```ts
/** A pending wait of the request loop, which a finished answer can wake. */
interface RequestLoopWait {
  wake: (() => void) | null;
}

/** Waits until the channel input drains or closes, or a request answer frees a place. */
function waitUntilRequestLoopResumes(input: Writable, wait: RequestLoopWait): Promise<void>;
```

**Flow:**

```text
answerDockerImageRequests
└─► waitUntilRequestLoopResumes(exec.input, wait) (modified) → resumes on input drain, close, or a free request slot
    └─► finished request answer wakes the request loop
```

1. `answerDockerImageRequests`: rename the local wait type from `ChannelRoomWait` to `RequestLoopWait` and the helper from `waitForChannelRoom` to `waitUntilRequestLoopResumes`; update the call site.
2. Update the interface and helper comments to state that the loop waits for input drain or close, or for a request answer to free a place; behavior is unchanged.

**Test scenarios:** None. The existing channel and mirror tests cover the behavior.

**Constraints:**
- No behavior or timing change.
- Keep the `drain` and `close` listener cleanup unchanged.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.test.ts test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `refactor: rename the Docker image mirror channel wait state (#52)`
