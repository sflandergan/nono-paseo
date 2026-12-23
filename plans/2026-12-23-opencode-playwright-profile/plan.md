# OpenCode Playwright Profile on macOS Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** Let sandboxed OpenCode agents on macOS launch Playwright's Chromium browsers by applying a plugin-owned profile that adds one rule for registering the two required Mach services.

**Architecture:** `prepareOpenCodeProfile` returns either the official `nolabs-ai/opencode` pack name or a validated `FilePath` for an atomically rewritten OpenCode Playwright profile. Profile application passes that value to launch construction, while Docker mount permission checks query the same profile named by the launch. A shared atomic-file writer also serves the existing agent Docker objects file; no dependencies or package boundaries change.

**Tech Stack:** TypeScript 7, Node.js 22+ built-ins (`node:fs/promises`, `node:crypto`, `node:test`), Paseo plugin SDK, nono Seatbelt profiles, pnpm, Prettier, Docker/Testcontainers integration tests.

## Global Constraints

- Work only on the existing `fix/48-opencode-playwright-profile` branch; reference issue #48 in the implementation commits or PR.
- On macOS (`process.platform === "darwin"`), every opening of a supported provider uses `opencode-playwright`; there is no setting.
- On every other platform, use `nolabs-ai/opencode`; do not write or pass the OpenCode Playwright profile and keep launch arguments unchanged.
- `prepareOpenCodeProfile` is the only place that chooses between the official OpenCode profile and the OpenCode Playwright profile.
- The profile extends `nolabs-ai/opencode` and adds exactly one `unsafe_macos_seatbelt_rules` entry, verbatim: `(allow mach-register (global-name-regex #"^(org\.chromium\.Chromium|com\.google\.chrome\.for\.testing)\.MachPortRendezvousServer\.[0-9]+$"))`.
- Write `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json` on every macOS opening with directory mode `0700` and file mode `0600`; write through a unique temporary file in the same directory and a rename, and remove the temporary file after a failure.
- The profile file is shared by all agents, receives no launch grant, and is not removed on archive.
- A profile write or path-resolution failure logs one warning naming the path and cause, then falls back to `nolabs-ai/opencode`; missing or invalid `PASEO_HOME` still refuses the opening.
- The official pack check and one-time pull continue to target `nolabs-ai/opencode`, even when the launch names a profile file.
- A nono rejection of the OpenCode Playwright profile fails the launch; never retry unsandboxed.
- The mount check reads denied paths from the profile named by the launch's `--profile` argument and rejects when that argument is absent.
- Do not change Linux launches, add GPU/IOKit access, enable Chromium's nested sandbox, support WebKit/Firefox/other browsers, or add project/UI profile selection.
- Add no package or dependency; all production changes are below `src/runtime-security/` except the logger argument in `src/index.server.ts`.
- Chromium must run with `--no-sandbox` (Playwright's default); full Chrome for Testing needs `--disable-gpu` for screenshots.
- Follow TDD for behavior changes and use domain-based test names that state concrete situations and outcomes.

## Domain model

| Glossary term | Implementing modules and types | Value objects introduced or reused |
|---|---|---|
| Profile | `profile-application/nono.ts` (`BuildNonoLaunchCommandInput.profile`), `profile-application/nono-directory-access.ts` | Reuses `AbsolutePath` for a not-yet-created atomic destination |
| Official OpenCode profile | `profile-application/opencode-profile.ts` (`OPENCODE_PACK`, `OpenCodeProfile`) | `OPENCODE_PACK` is the literal pack identity `nolabs-ai/opencode` |
| OpenCode Playwright profile | `profile-application/opencode-playwright-profile.ts` (`OPENCODE_PLAYWRIGHT_PROFILE`), `opencode-playwright-profile-file.ts`, `prepare-opencode-profile.ts` | Reuses `DirectoryPath`, `AbsolutePath`, and validated `FilePath`; adds `FileRole` value `"OpenCode Playwright profile"` |
| Profile application | `profile-application/apply-profile.ts`, `profile-application/prepare-opencode-profile.ts`, `src/index.server.ts` | Reuses `DirectoryPath`, `FilePath`, and `OpenCodeProfile` |
| Agent Docker object | `docker-access/agent-docker-objects-file.ts` continues to persist existing state through `atomic-file.ts` | Reuses existing `AgentId`, `AgentDockerObjectsState`, and `AbsolutePath`; no new domain value object |
| Sandbox | `profile-application/nono.ts` and the OpenCode Playwright profile's single Mach registration rule | No new value object |

`PluginLogger`, `joinAbsolutePath`, and `writeFileAtomically` are infrastructure named for their concrete effects, not new domain concepts. No glossary or ADR change is needed: the accepted spec's glossary terms and ADR 0009 are already committed on this branch.

## File structure

- `src/runtime-security/absolute-path.ts`: gains `joinAbsolutePath` for naming paths below an absolute one.
- `src/runtime-security/atomic-file.ts`: shared atomic private-file replacement.
- `src/runtime-security/plugin-logger.ts`: shared warning sink, renamed mechanically from Docker-only logging.
- `src/runtime-security/profile-application/opencode-profile.ts`: official pack identity and launch-selectable profile union.
- `src/runtime-security/profile-application/opencode-playwright-profile.ts`: pure OpenCode Playwright profile JSON value and exact Seatbelt rule.
- `src/runtime-security/profile-application/opencode-playwright-profile-file.ts`: deterministic profile destination, atomic rewrite, and canonical path validation.
- `src/runtime-security/profile-application/prepare-opencode-profile.ts`: sole platform choice; writes the profile file on macOS, or warns and falls back to the official profile.
- `src/runtime-security/profile-application/{apply-profile,nono,nono-directory-access,file-path}.ts`: composition, launch argument, same-profile mount query, and file role changes.
- `src/index.server.ts`: passes the shared logger into profile application.
- `test/runtime-security/atomic-file.test.ts` and `test/runtime-security/profile-application/{opencode-playwright-profile,prepare-opencode-profile}.test.ts`: new lowest-layer behavior tests.
- Existing profile application, mount permission, entrypoint, Docker objects, and Linux integration tests: regression and composition coverage.
- `docs/{ARCHITECTURE,TESTING}.md`, `docs/features/{index,profile-application}.md`, and `README.md`: implemented behavior, current launch contract, and manual macOS acceptance guidance.

## Docs used

- `plans/2026-12-23-opencode-playwright-profile/spec.md`
- `docs/agents/planner.md`
- `docs/ARCHITECTURE.md`
- `CONTEXT-MAP.md`
- `docs/contexts/README.md`
- `docs/contexts/runtime-security/CONTEXT.md`
- `docs/adr/index.md` and `docs/adr/0009-opencode-playwright-profile-on-macos.md`
- `docs/features/index.md` and `docs/features/profile-application.md`
- `docs/LOGGING.md`
- `docs/TESTING.md`
- `docs/CODING_GUIDELINES.md`
- `README.md` (current launch-prefix and installation contract)
- GitHub issue #48

UI-design preflight: the approved spec says `ui-design: not-required`, consistent with this backend-only change. No UI-design or UI-integration artifacts are part of this plan. Grilling is not needed because the plan introduces no domain term beyond the accepted glossary and makes no architectural decision beyond accepted ADR 0009.

## Verification baseline

Run the repository gate in this order from the repository root:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command exits 0. The Linux integration suite must show `--profile nolabs-ai/opencode`, must find no `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`, and must retain its real sandboxed OpenCode turn and Docker workspace mount scenarios. Manual macOS acceptance in Task 04 is additionally required and its results must be recorded in the PR; the Linux suite cannot prove Chromium starts on macOS.

## Tasks

| Task | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|
| 01 — Extract atomic file writing | Share private atomic replacement while preserving agent Docker objects behavior and cleaning failed temporary writes. | `src/runtime-security/absolute-path.ts`, `atomic-file.ts`, `docker-access/agent-docker-objects-file.ts`, their tests | Two focused Node test files; typecheck | [tasks/01-extract-atomic-file-writing.md](tasks/01-extract-atomic-file-writing.md) |
| 02 — Add profile content and selection | Define the exact profile, and prepare it for macOS openings, falling back with one warning. | New profile modules/tests, `plugin-logger.ts` and logger importers, `file-path.ts` | Profile content and preparation tests plus affected existing tests; typecheck | [tasks/02-add-profile-content-and-selection.md](tasks/02-add-profile-content-and-selection.md) |
| 03 — Apply the prepared profile | Launch with the prepared profile and query denied paths from the launch's own profile. | `apply-profile.ts`, `nono.ts`, `nono-directory-access.ts`, `index.server.ts`, related tests | Four focused Node test files; typecheck | [tasks/03-apply-selected-profile.md](tasks/03-apply-selected-profile.md) |
| 04 — Verify integration and document acceptance | Assert Linux remains on the official pack without a profile file, document behavior, and run the full gate plus macOS acceptance. | Linux integration scenario, architecture/feature/testing docs | Full repository gate and real-agent macOS Playwright/Docker checks | [tasks/04-verify-integration-and-document-acceptance.md](tasks/04-verify-integration-and-document-acceptance.md) |
