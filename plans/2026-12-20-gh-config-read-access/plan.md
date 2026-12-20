# Read-only access to the host's GitHub CLI configuration Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** Sandboxed `gh` reads the user's existing host login because openings of supported
providers gain one read-only grant for the GitHub CLI configuration directory.

**Architecture:** Profile application only. A new resolver module selects the directory from the
plugin's trusted process environment in gh's order (`GH_CONFIG_DIR`, then `$XDG_CONFIG_HOME/gh`,
then `$HOME/.config/gh`), canonicalizes it, and returns `DirectoryPath | null`. `applyProfile`
passes it to `buildNonoLaunchCommand`, which emits a single `--read` grant when the directory is
outside the scope. The Docker access path and the entrypoint are unchanged.

**Tech Stack:** TypeScript (Node.js `node --test` unit tests), nono launch argv construction,
Docker/testcontainers integration suite, Markdown documentation.

## Global Constraints

- On by default for every opening of a supported provider; no configuration, no plugin setting,
  no environment variable added by the plugin, and no plugin-written files.
- Resolution reads only the plugin process's trusted environment, in this order:
  `GH_CONFIG_DIR` when set and nonempty; `$XDG_CONFIG_HOME/gh` when `XDG_CONFIG_HOME` is set and
  nonempty; `$HOME/.config/gh`. Agent request environment and metadata never select the path.
- The grant is one read-only `--read <directory>` before `--`, emitted only when the canonical
  directory exists and lies outside the scope. Any lookup failure grants nothing, never refuses
  the opening, and logs nothing.
- The plugin reads no file inside the directory and never sees, logs, or writes token material.
  No new write grant.
- Accepted exposure (ADR 0005): the agent can read the user's gh credential (for example
  `gh auth token`) and act as the user on GitHub within that token's scopes, until #33 provides
  credential protection.
- `gh` writes inside the directory (`gh auth login`/`switch`/`logout`, `gh config set`) fail with
  a permission error by design. A Linux/WSL2 Secret Service login is not reachable from the
  sandbox; `hosts.yml` storage works. A file inside the directory that links outside it is not
  covered by the grant.

## UI Design

The spec's `## UI Design` section reads `ui-design: not-required`. This is a backend-only
launch-grant change with no presentation surface, so the marker matches the content; no
UI-design artifacts, preview scenarios, or integration evidence apply.

## Resolved assumptions

These readings are pinned by tests in the tasks below; there are no open questions.

- **Candidate selection never falls through past a nonempty variable.** The first nonempty of
  `GH_CONFIG_DIR`, `XDG_CONFIG_HOME`, `$HOME` selects the only candidate. Only unset or empty
  values fall through. A relative, missing, or non-directory selected candidate yields `null`
  even when a lower-priority directory exists (gh itself would look only in the selected
  directory, so granting a lower-priority one would widen exposure without helping `gh`).
- **The resolver reads `process.env` internally** and takes no environment parameter, following
  the existing zero-argument resolvers (`resolveOpenCodeRuntimeDirectory`,
  `resolvePaseoHomeDirectory`). Unit tests drive it through `withPluginEnvironment`.
- **Names preserve the domain term's branding:** the exported function is
  `resolveGitHubCliConfigurationDirectory` and the launch input field is
  `gitHubCliConfigurationDirectory`, mirroring `openCodeRuntimeDirectory` and the module file
  `github-cli-configuration-directory.ts` mandated by the spec.
- **Integration seeding uses the default home location.** The test image seeds
  `$HOME/.config/gh/{config.yml,hosts.yml}` with a stub token in the payload materialized into
  the real home, exercises the `$HOME/.config/gh` step end-to-end (the `GH_CONFIG_DIR` and
  `XDG_CONFIG_HOME` steps are covered by unit tests), and pins `gh` 2.108.0 — the version the
  spec measured — with per-architecture SHA-256 checksums verified against the release. The
  "no configuration directory" case renames the seeded directory aside, opens a second agent,
  asserts its launch carries no gh grant, and restores the directory.

## Domain model

| Glossary term (Runtime Security `CONTEXT.md`) | Modules and types that implement it | Value objects |
|---|---|---|
| **GitHub CLI configuration directory** (`docs/contexts/runtime-security/CONTEXT.md:63-67`, added with the spec) | `src/runtime-security/profile-application/github-cli-configuration-directory.ts` — `resolveGitHubCliConfigurationDirectory()`; `"GitHub CLI configuration directory"` added to `DirectoryRole` in `directory-path.ts`; `BuildNonoLaunchCommandInput.gitHubCliConfigurationDirectory` in `nono.ts`; wiring in `applyProfile` (`apply-profile.ts`) | Reuses the existing `DirectoryPath` value object; introduces none |
| **Profile application** | `apply-profile.ts` (modified to resolve and pass the directory); `docs/features/profile-application.md` (updated in Task 05) | — |

No new value object is introduced. **Credential protection** is explicitly not implemented here
(spec non-goal; tracked in #33).

## Docs used

- `plans/2026-12-20-gh-config-read-access/spec.md` (approved spec, issue #32)
- `docs/agents/planner.md`
- `docs/ARCHITECTURE.md`
- `CONTEXT-MAP.md`, `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md`
- `docs/adr/index.md`, `docs/adr/0005-read-only-github-cli-configuration.md` (both landed with
  the spec; no task changes them)
- `docs/features/index.md`, `docs/features/profile-application.md`
- `docs/LOGGING.md` (no logging rules stated; the spec requires logging nothing on lookup failure)
- `docs/TESTING.md`
- `docs/CODING_GUIDELINES.md`
- `README.md` (launch prefix and effective filesystem access sections Task 05 edits)

## Verification baseline

From `docs/TESTING.md`, for code changes run in order:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run format:check`
4. `pnpm build`
5. `pnpm test:integration` (runs the built `dist/`; build first)

Each task below runs its focused tests while implementing and the baseline steps that apply to
it; Task 04 ends with the full gate including `pnpm test:integration`. The macOS keychain path
is verified manually (Task 05): with a keychain-based `gh` login on the host, a sandboxed turn's
`gh auth token` exits 0 with no keychain prompt. The integration suite does not cover it.

## Rollout notes (after merge, not implementation tasks)

- Running agents keep their launch grants until reopened; rollback is a plain revert (the
  feature writes no state).
- After this lands, comment on #32 that the environment-token direction was replaced by this
  design, and keep #33 as the route to credential protection.

## Task overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 01 | Resolve the GitHub CLI configuration directory | Add the trusted-environment resolver returning `DirectoryPath \| null` | `src/runtime-security/profile-application/github-cli-configuration-directory.ts`, `directory-path.ts`, `test/runtime-security/profile-application/github-cli-configuration-directory.test.ts` | `node --test test/runtime-security/profile-application/github-cli-configuration-directory.test.ts` | [tasks/01-resolve-github-cli-configuration-directory.md](tasks/01-resolve-github-cli-configuration-directory.md) |
| 02 | Emit the GitHub CLI read grant in the nono launch | Add the launch input field and emit `--read` outside the scope, before `--` | `src/runtime-security/profile-application/nono.ts`, `test/runtime-security/profile-application/nono.test.ts` | `node --test test/runtime-security/profile-application/nono.test.ts` and `pnpm run typecheck` | [tasks/02-emit-github-cli-read-grant-in-launch.md](tasks/02-emit-github-cli-read-grant-in-launch.md) |
| 03 | Apply the GitHub CLI read grant on openings | Resolve in `applyProfile`, pass to the launch, and keep host env from varying existing tests through a shared test helper | `src/runtime-security/profile-application/apply-profile.ts`, `test/runtime-security/profile-application/plugin-environment.ts`, `test/runtime-security/profile-application/apply-profile.test.ts`, `test/runtime-security/plugin-entrypoint.test.ts` | `pnpm run typecheck` and `pnpm test` | [tasks/03-apply-github-cli-read-grant-on-openings.md](tasks/03-apply-github-cli-read-grant-on-openings.md) |
| 04 | Prove sandboxed gh access in the integration suite | Pin `gh` in the test image, seed a stub login, and assert reads work while writes fail | `test/integration/Dockerfile`, `test/integration/support/container.ts`, `test/integration/support/fixture-worktree.ts`, `test/integration/support/nono-policy.ts`, `test/integration/scenarios/github-cli-configuration.ts`, `test/integration/profile-application.test.ts` | `pnpm build` and `pnpm test:integration` | [tasks/04-prove-sandboxed-gh-access-in-integration-suite.md](tasks/04-prove-sandboxed-gh-access-in-integration-suite.md) |
| 05 | Document the GitHub CLI configuration read grant | Update README, architecture, and the feature map; verify the macOS keychain path manually | `README.md`, `docs/ARCHITECTURE.md`, `docs/features/profile-application.md` | `grep` absence/presence checks named in the task (documentation-only change) | [tasks/05-document-github-cli-read-access.md](tasks/05-document-github-cli-read-access.md) |
