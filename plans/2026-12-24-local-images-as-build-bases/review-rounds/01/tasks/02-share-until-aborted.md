# Task 02: Share `untilAborted`

**Objective:** The helper exists once and both modules import it.

**Depends on:** None

**Files:**
- Create: `src/runtime-security/until-aborted.ts` — waits for a promise until a signal aborts
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-exec.ts` — imports it
- Modify: `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts` — imports it

**Declarations:**

```ts
/** The promise's result, or a rejection with the signal's reason when it aborts first. */
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T>;
```

**Flow:**

```text
Command or step with a time limit
├─► openDockerBuilderExec(daemon, containerId, command, signal) → DockerBuilderExec
│   └─► untilAborted(promise, signal) → result (new)
└─► step(description, run) → result | null
    └─► untilAborted(promise, signal) → result (new)
```

1. `untilAborted`: take the version from `docker-image-mirror.ts`. It adds no listener when the signal has already aborted, and removes its listener once the promise settles.
2. `untilAborted`: a promise that rejects after the abort causes no unhandled rejection.

**Test scenarios:** None. Behavior does not change; the tests of both callers cover it.

**Constraints:**
- Delete both private copies.
- Give the new module a header comment, as `docs/CODING_GUIDELINES.md` requires.

**Verify:** `grep -rn "function untilAborted" src` finds one definition; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `refactor: share the wait that ends on an abort (#52)`
