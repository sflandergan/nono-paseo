# Task 04 — Bound the idle override

**Objective:** An idle override longer than Node's largest timer delay leaves the default
15 minutes, instead of stopping the Docker builder about 1 ms after every idle start.

**Finding:** F12 (low).

## Context

- In `src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts`,
  `dockerBuilderIdleMs(env)` accepts any positive safe integer from
  `NONO_PASEO_DOCKER_BUILDER_IDLE_MS`. `startCountdown` passes it to `setTimeout`.
- Node replaces delays above 2147483647 ms (2³¹−1) with 1 ms and emits a
  `TimeoutOverflowWarning`.
- `docker-access.ts` reads the variable in production.

## Files

- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.test.ts`

## Steps

- [ ] **Failing test:**
  `"an idle time longer than a timer can wait leaves the default idle time"`. Assert that
  `dockerBuilderIdleMs({ NONO_PASEO_DOCKER_BUILDER_IDLE_MS: "2147483648" })` equals
  `DEFAULT_DOCKER_BUILDER_IDLE_MS`, and that `"2147483647"` returns `2147483647`.

- [ ] **Run**
  `node --test test/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.test.ts`.
  Expected: the new test fails.

- [ ] **Implement.**
  - Add a private constant
    `const MAX_TIMER_DELAY_MS = 2_147_483_647; // setTimeout treats longer delays as 1 ms`.
  - In `dockerBuilderIdleMs`, return the default unless the parsed value is at most that
    constant. The `Number.isSafeInteger` check is then redundant; remove it.
  - Update the JSDoc: "the override when it is a positive whole number of milliseconds a timer
    can wait, else 15 minutes".

- [ ] **Verify:** run the focused test again; it passes. Then run `pnpm run typecheck` and
  `pnpm run format`.

- [ ] **Commit:** `Ignore Docker builder idle overrides longer than a timer can wait`
