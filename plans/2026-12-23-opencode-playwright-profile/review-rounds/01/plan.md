# OpenCode Playwright Profile Review Fixes, Round 01

**Goal:** Keep the general testing guide free of the manual macOS procedure, and catch an OpenCode
Playwright profile that nono refuses to load before it reaches a Mac.

## Review context

- **Reviewed:** [PR #49](https://github.com/sflandergan/nono-paseo/pull/49), branch
  `fix/48-opencode-playwright-profile`, issue #48.
- **Revisions:** base `bfb4a5ae4c981982a16fb783ff21a35e449389a4`, head
  `c81736b82c895481acccba98f033b33ead3cd58e`, no local changes.
- **Result:** no correctness, security, or architecture defects; one low-severity finding and one
  test improvement were approved for this round.

## Approved findings

- **F1 (low):** `docs/TESTING.md:56` to the end of the file holds a manual acceptance procedure for
  one feature on one platform. Several agent roles load that file as general guidance. The approved
  spec asked for this placement, so the spec and Task 04 of the implementation plan change too.
- **F2 (test improvement):** no automated test loads the generated profile with real nono. A
  top-level `name` field that nono rejects passed every unit test and was found only in the manual
  run on a Mac; `c81736b` fixed it.

## Fix strategy

- **F1:** remove the section from `docs/TESTING.md`. Task 04 of the implementation plan keeps the
  only copy of the procedure.
- **F2:** add an integration step that writes the profile into the disposable container and has
  nono resolve it. No production code changes.

## Domain model

This round changes no production code and adds no glossary term.

## Docs used

- `docs/TESTING.md`
- `docs/CODING_GUIDELINES.md`
- `docs/agents/planner.md`
- `docs/adr/0009-opencode-playwright-profile-on-macos.md`
- `plans/2026-12-23-opencode-playwright-profile/spec.md`

## Verification baseline

Task 01 changes documentation only and needs no application checks. Task 02 needs the complete gate,
in this order, from the repository root:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command exits 0. Report an unavailable command with its exact exit code; do not
substitute a narrower run.

## Tasks

| Task | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|
| 01: Move the manual macOS check out of the testing guide | Make Task 04 the only copy of the procedure. | `docs/TESTING.md`, `spec.md`, implementation Task 04 | Text search and diff inspection | [tasks/01-move-manual-macos-check.md](tasks/01-move-manual-macos-check.md) |
| 02: Load the profile with real nono | Fail the integration suite when nono cannot load the generated profile. | `test/integration/scenarios/opencode-playwright-profile.ts`, `test/integration/profile-application.test.ts` | Complete gate, after seeing the step reject a broken profile | [tasks/02-load-profile-with-nono.md](tasks/02-load-profile-with-nono.md) |

The tasks are independent.

## Finding map

| Finding or comment | Outcome |
|---|---|
| F1, thread `5035438684` on `docs/TESTING.md:56` | Task 01 |
| F2 | Task 02 |
| Threads `5033500188`, `5033510265`, `5033516855`, `5033575523`, `5033590579`, `5033622687`, `5033626360`, `5033645321` | No task: already addressed on the branch |
| Outdated PR title and description | No task: a GitHub edit, drafted separately for the user's approval |
| First Docker workspace mount fails on Docker Desktop | No task: tracked in #50 |
