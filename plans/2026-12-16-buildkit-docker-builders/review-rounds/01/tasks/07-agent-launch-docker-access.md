# Task 07 — Agent launch Docker access

**Objective:** What Docker access hands to an agent's launch is named `AgentLaunchDockerAccess`,
and its absence is expressed only as `null`.

**Findings:** D3 (PR thread 4987408584: "The naming feels off. What is an access opening?") and
F7 (low).

## Context

- `src/runtime-security/docker-access/docker-access-opening.ts` exports `DockerAccessOpening`,
  which carries `socketPath: UnixSocketPath` and
  `buildx: BuildxBuilderDefinition | null`. "Opening" is the glossary's word for a session start,
  not for this value.
- `src/runtime-security/profile-application/apply-profile.ts` declares
  `readonly docker?: DockerAccessOpening | null;`. Omitted and `null` both mean "no Docker
  access", which breaks `docs/CODING_GUIDELINES.md` "Absent values": do not use both for the
  same meaning in one flow. Every caller already passes `docker` explicitly
  (`src/index.server.ts:28` and all tests).
- `src/runtime-security/profile-application/nono.ts` `BuildNonoLaunchCommandInput` has
  `readonly dockerProxySocketPath: string | null;` next to
  `readonly buildxDirectory?: DirectoryPath;`. `buildNonoArguments` uses
  `...(buildxDirectory ? ["--allow", buildxDirectory] : [])`.
- `plans/2026-12-16-buildkit-docker-builders/plan.md` lists
  `docker-access-opening.ts (DockerAccessOpening)` in its domain table and value objects.

## Files

- Rename: `src/runtime-security/docker-access/docker-access-opening.ts` →
  `src/runtime-security/docker-access/agent-launch-docker-access.ts` (use `git mv`)
- Modify: `src/runtime-security/docker-access/docker-access.ts`,
  `src/runtime-security/profile-application/apply-profile.ts`,
  `src/runtime-security/profile-application/nono.ts`
- Modify: `plans/2026-12-16-buildkit-docker-builders/plan.md` (domain table and value objects)
- Test: `test/runtime-security/profile-application/apply-profile.test.ts`,
  `test/runtime-security/profile-application/nono.test.ts`,
  `test/runtime-security/plugin-entrypoint.test.ts`,
  `test/runtime-security/docker-access/docker-access.test.ts`

## Steps

- [ ] **Rename** the file with `git mv`, and rename the type to `AgentLaunchDockerAccess`. Header
  comment: "What Docker access gives one launch of an agent: its Docker daemon proxy socket and,
  when written, its buildx builder definition." Update every import and reference; check with
  `grep -rn "DockerAccessOpening\|docker-access-opening" src test`, which should end up empty.
  Rename the local variables and test helpers named `opening` and `openOpening` in
  `docker-access.test.ts` to `launchAccess` and `openLaunchAccess`.

- [ ] **Make absence `null` only.**
  - In `ApplyProfileOptions`, write `readonly docker: AgentLaunchDockerAccess | null;` and drop
    `const docker = options.docker ?? null;` in favour of `options.docker`.
  - In `BuildNonoLaunchCommandInput`, write `readonly buildxDirectory: DirectoryPath | null;`.
  - In `buildNonoArguments`, write `buildxDirectory === null ? [] : ["--allow", buildxDirectory]`.
  - In `applyProfile`, pass `buildxDirectory: options.docker?.buildx?.directory ?? null`.
  - Update the JSDoc on both fields: `null` means no Docker access, or no buildx builder
    definition.

- [ ] **Update tests** that build `BuildNonoLaunchCommandInput` (`nono.test.ts`) to pass
  `buildxDirectory: null` where they omitted it.

- [ ] **Update the plan's domain table.** In `plans/2026-12-16-buildkit-docker-builders/plan.md`,
  replace `docker-access-opening.ts` (`DockerAccessOpening`) with
  `agent-launch-docker-access.ts` (`AgentLaunchDockerAccess`) in the table and in the "Value
  objects introduced" line.

- [ ] **Verify:** `pnpm run typecheck`, then
  `node --test test/runtime-security/profile-application/*.test.ts test/runtime-security/plugin-entrypoint.test.ts test/runtime-security/docker-access/docker-access.test.ts`,
  then `pnpm run format` and `pnpm test`.

- [ ] **Commit:** `Name what Docker access gives a launch and express its absence only as null`
