# Task 06 — Idle time from measured runtime

**Objective:** The integration suite's Docker builder idle time comes from measured scenario
runtime instead of an arbitrary 20 s, and GitHub CI scales it ×10.

**Feedback:** 4988990581.

## Context

- `test/integration/support/container.ts` sets `NONO_PASEO_DOCKER_BUILDER_IDLE_MS: "20000"` on the
  daemon container, with the comment "A short idle time lets the suite observe the Docker builder
  stopping and starting again." The value was chosen, not measured.
- `test/integration/scenarios/docker-builds.ts` waits for the idle stop in
  `assertBuilderStopsWhenIdleAndStartsAgain` with `IDLE_STOP_TIMEOUT_MS = 90_000`. That wait is the
  only place the idle time costs test time: one idle period after the last build.
- The idle time must be longer than the longest gap between two exec connections into the Docker
  builder inside the scenario (the builder only counts idle time after the last connection
  closes), otherwise the builder stops mid-scenario and restarts, which adds time and hides
  problems. Gaps between scripted turns include agent-turn overhead, so they must be measured.
- `docs/TESTING.md` states the 20 s value in the paragraph about the idle override.
- GitHub Actions sets `CI=true`; the suite runs on the host side of the container, so
  `process.env.CI` is readable in `container.ts`.

## Files

- Modify: `test/integration/support/container.ts`
- Modify: `test/integration/scenarios/docker-builds.ts`
- Modify: `docs/TESTING.md`

## Steps

- [x] **Measure.** Temporarily log, in `docker-builds.ts`, the time between the end of each build
  step and the start of the next one that connects to the Docker builder (`Date.now()` before and
  after each `runScriptedTurn`). Run `pnpm build` then `pnpm test:integration` locally and record
  the longest gap. Remove the temporary logging.
- [x] **Set the value.** Define in `container.ts` a constant derived from the measurement, for
  example `DOCKER_BUILDER_IDLE_MS = Math.max(5_000, Math.ceil(longestGapMs * 2 / 1_000) * 1_000)`
  written out as a plain number with a comment naming the measured gap, and multiply it by 10 when
  `process.env.CI` is set. Pass it as `NONO_PASEO_DOCKER_BUILDER_IDLE_MS`. Replace the old comment
  with one that states what the value must exceed (the longest gap between builds in the scenario)
  and why CI multiplies it (slower runners).
- [x] **Derive the wait.** Export the effective idle time from `container.ts` (or a small constant
  module it already uses) and set `IDLE_STOP_TIMEOUT_MS` in `docker-builds.ts` to that idle time
  plus a fixed margin of 60 s instead of the literal `90_000`.
- [x] **Docs.** In `docs/TESTING.md` replace "`NONO_PASEO_DOCKER_BUILDER_IDLE_MS=20000`" with the
  new value, the measured gap it is based on, and the ×10 CI factor.
- [x] **Run** `pnpm build`, `pnpm test:integration`, `pnpm run typecheck`, and
  `pnpm run format:check`. Expected: the Docker builds scenario passes, the builder is still
  running between builds, and it stops after the idle period. Report the measured gap and the
  scenario's total runtime before and after.
- [x] **Commit:** `Derive the integration Docker builder idle time from measured runtime`.
