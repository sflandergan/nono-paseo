# OpenCode Playwright Profile Review Fixes, Round 02

**Goal:** Make profile preparation one step that also provides the official pack, and make the mount
check and the profile tests say what they mean.

## Review context

- **Reviewed:** [PR #49](https://github.com/sflandergan/nono-paseo/pull/49), branch
  `fix/48-opencode-playwright-profile`, issue #48.
- **Revisions:** base `bfb4a5ae4c981982a16fb783ff21a35e449389a4`, head
  `0ea88372d13ebaff40705f162a49984585b5bdff`. The only local change was the untracked
  `review-rounds/` directory.
- **Result:** no security, correctness, or data-loss defects. Five low-severity findings and one
  design change were approved for this round.

## Approved findings

- **D1 (design change):** the official pack check and `nono pull` run inside
  `buildNonoLaunchCommand`, whose name hides a network pull. They move into
  `prepareOpenCodeProfile`.
- **F1 (low):** `nono-directory-access.ts` calls the launch's `--profile` and `--workdir` arguments
  "grants".
- **F2 (low):** the test that denied paths come from the launch's own profile has an unclear name
  and depends on a hidden branch in the fake nono.
- **F3 (low):** a test covers a launch without a nono profile, which the plugin cannot produce. The
  guard stays, because it refuses mounts safely; its extra checks and the test go.
- **F4 (low):** two profile test names are vague or overloaded.
- **F5 (low):** `opencode-profile.ts` declares its exported type after its constant, against
  `docs/CODING_GUIDELINES.md`, "File organisation".

## Fix strategy

- `applyProfile` finds nono once and passes it to `prepareOpenCodeProfile` and
  `buildNonoLaunchCommand`. The latter then only assembles arguments.
- A missing nono, or a failed pack check or pull, still refuses the launch on every platform. Only a
  failure to write or resolve the macOS profile file falls back to the official profile.
- **Accepted side effect:** when several prerequisites are broken, a nono or pack error is reported
  before an OpenCode runtime directory error.
- The profile content, its permissions, and the launch arguments do not change.

## Domain model

| Glossary term | Implementing modules and types | Value objects introduced or reused |
|---|---|---|
| Official OpenCode profile | `profile-application/opencode-pack.ts` (`ensureOpenCodePack`), `opencode-profile.ts` (`OPENCODE_PACK`, `OpenCodeProfile`) | Reuses `FilePath` |
| OpenCode Playwright profile | `profile-application/prepare-opencode-profile.ts` | Reuses `DirectoryPath`, `FilePath` |
| Profile application | `profile-application/apply-profile.ts`, `profile-application/nono.ts` | Reuses `DirectoryPath`, `FilePath` |

`nono-executable.ts` is infrastructure named after its one job. No glossary or ADR change is needed:
ADR 0001 and ADR 0009 do not say which module does the work.

## Docs used

- `docs/CODING_GUIDELINES.md`
- `docs/TESTING.md`
- `docs/ARCHITECTURE.md`
- `docs/agents/planner.md`
- `docs/contexts/runtime-security/CONTEXT.md`
- `docs/features/profile-application.md`
- `docs/adr/0001-automatic-official-pack-bootstrap.md`
- `docs/adr/0009-opencode-playwright-profile-on-macos.md`
- `plans/2026-12-23-opencode-playwright-profile/spec.md`

## Verification baseline

From the repository root, in this order:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command exits 0. Report an unavailable command with its exact exit code; do not
substitute a narrower run. Task 04 also needs a headless Playwright run from a real sandboxed agent
on a Mac, because D1 changes the macOS launch path.

## Tasks

| Task | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|
| 01: Prepare the official pack with the profile | Move the pack check and pull out of launch construction. | `opencode-pack.ts`, `nono-executable.ts`, `prepare-opencode-profile.ts`, `nono.ts`, `apply-profile.ts`, their tests, `spec.md`, feature map | Profile application tests; typecheck | [tasks/01-prepare-official-pack.md](tasks/01-prepare-official-pack.md) |
| 02: Clarify the mount check's profile | Name the launch arguments correctly and test the profile both nono queries use. | `nono-directory-access.ts`, `mount-permission-check.test.ts`, `spec.md` | Mount permission tests; typecheck | [tasks/02-clarify-mount-check-profile.md](tasks/02-clarify-mount-check-profile.md) |
| 03: Clarify the profile tests | State what the profile permits, shorten a test name, and order `opencode-profile.ts`. | `opencode-profile.ts`, two profile tests | Two test files; typecheck | [tasks/03-clarify-profile-tests.md](tasks/03-clarify-profile-tests.md) |
| 04: Verify the round | Run the full gate and the headless macOS check on the new head. | None | Full gate; Playwright on a Mac | [tasks/04-verify-round.md](tasks/04-verify-round.md) |

Run the tasks in order. Tasks 01 and 02 both edit `spec.md`, and Tasks 01 and 03 both edit
`prepare-opencode-profile.test.ts`.

## Finding map

| Finding or comment | Outcome |
|---|---|
| D1, thread `5046070948` on `prepare-opencode-profile.ts:23` | Task 01 |
| F1, thread `5046047594` on `nono-directory-access.ts:61` | Task 02 |
| F2, thread `5046106246` on `mount-permission-check.test.ts:98` | Task 02 |
| F3, thread `5046119829` on `mount-permission-check.test.ts:109` | Task 02 |
| F4, threads `5046137975` on `opencode-playwright-profile.test.ts:8` and `5046151849` on `prepare-opencode-profile.test.ts:67` | Task 03 |
| F5 | Task 03 |
| No recorded gate for the reviewed head | Task 04 |
| Thread `5035438684` on `docs/TESTING.md:56` | No task: fixed in `c774dbc` |
| Threads `5033500188`, `5033510265`, `5033516855`, `5033575523`, `5033590579`, `5033622687`, `5033626360`, `5033645321` | No task: resolved earlier |
| `plan.md` of the implementation still lists `docs/TESTING.md`; the feature map no longer says why the git common directory is granted | No task: optional improvements left out of the approved fix set |
