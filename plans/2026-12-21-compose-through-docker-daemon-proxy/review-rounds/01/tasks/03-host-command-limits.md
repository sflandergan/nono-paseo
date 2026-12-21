# Task 03 — Define host-command limits once

## Objective

Replace the three copies of the 1 MiB captured-output limit and the two copies of the 15 s
Docker CLI timeout (with their deadline clamp) by one documented definition each, per "Define
each domain rule and constant once" (`docs/CODING_GUIDELINES.md`).

Finding: F3. PR thread 5008212835 ("Where does this limit come from?").

## Files

- Create: `src/runtime-security/host-command-limits.ts`
- Create test: `test/runtime-security/host-command-limits.test.ts`
- Modify: `src/runtime-security/docker-access/docker-cli-plugins.ts` (lines 48-49, 126-127 before Task 01)
- Modify: `src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts` (lines 76-77, 181-182)
- Modify: `src/runtime-security/profile-application/nono.ts` (line 75, 385)

## Dependencies

Task 01 (edits the same region of `docker-cli-plugins.ts`).

## Interfaces

`host-command-limits.ts` (module comment: "Limits for host commands the plugin runs during a
hook: captured output size and Docker CLI run time."):

```ts
/**
 * The most stdout or stderr the plugin captures from one host command. Every command it runs
 * (`nono`, `docker info`, `docker buildx create`) prints at most a few kilobytes; the cap only
 * bounds memory in the Paseo daemon process if a command misbehaves, and exceeding it fails that
 * command.
 */
export const HOST_COMMAND_OUTPUT_LIMIT_BYTES = 1024 * 1024;

/**
 * The longest a host Docker CLI run during an opening may take before the hook deadline caps it
 * further; measured runs take about 0.5 s.
 */
export const DOCKER_CLI_TIMEOUT_MS = 15_000;

/** The time a host command may run: `limitMs`, cut to what is left before `deadline`, at least 1 ms. */
export function hostCommandTimeoutMs(limitMs: number, deadline: number, now = Date.now()): number
```

`nono.ts` keeps its own `PROFILE_CHECK_TIMEOUT_MS` / `PACK_PULL_TIMEOUT_MS` (different commands
with different measured budgets) but uses `HOST_COMMAND_OUTPUT_LIMIT_BYTES`. Do not change
`DAEMON_REQUEST_TIMEOUT_MS` (an HTTP request, not a host command).

## Steps

- [ ] **Step 1: Failing test.** `test/runtime-security/host-command-limits.test.ts`:
  `a host command timeout is the limit while the deadline is further away`,
  `a host command timeout is cut to the time left before the deadline`,
  `a host command timeout past the deadline is 1 ms`. Run it; expect failure.
- [ ] **Step 2: Implement** the module. Re-run; expect pass.
- [ ] **Step 3: Replace the copies** in the three modules; delete `DOCKER_INFO_TIMEOUT_MS`,
  `BUILDX_CREATE_TIMEOUT_MS`, both `OUTPUT_LIMIT_BYTES`, and `NONO_OUTPUT_LIMIT_BYTES`.
  Confirm `grep -rn "1024 \* 1024\|15_000" src` prints only `host-command-limits.ts` and
  `docker-daemon-client.ts:76`.
- [ ] **Step 4: Verify.** `pnpm run format`, `pnpm run typecheck`, `pnpm test`.
- [ ] **Step 5: Commit:** `Define host command output and Docker CLI time limits once (#40)`
