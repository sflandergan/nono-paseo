# Review-fix round 03 — git access for linked worktrees

> **For implementation agents:** Execute this round task-by-task from the files under `tasks/`.
> Each task file is self-contained.

## Review context

- **Reviewed:** PR [#28](https://github.com/sflandergan/nono-paseo/pull/28), branch
  `feature/3-linked-worktree-git-writes`, base `f2cfcf8` (`origin/main`) → head `ad59a21`. A local
  `main` ref older than `origin/main` makes a plain `git diff main...HEAD` pull in unrelated
  commits; always diff against `origin/main`.
- **Approved scope:** `plans/2026-12-16-linked-worktree-git-writes/spec.md` (revised 2026-12-17),
  `plan.md` (issue #3), and review rounds 01 and 02. The design is the one in the spec and
  `review-rounds/02/plan.md`: a linked worktree gets one read-write `--allow GIT_COMMON_DIRECTORY`
  grant; a git directory without a `commondir` file keeps one read-only grant. `plan.md` and
  `tasks/01-…` still describe the superseded split-grant design and stay as historical records
  (operator decision D6).
- **Operator decisions (2026-12-19):**
  - D1 — the caller (`applyProfile`) owns what a git discovery failure means; discovery does not
    mention launches and does not swallow errors.
  - D2 — "byte-identical" is slop for "unchanged"; rewrite the one sentence that uses it.
  - D3 — call the shared git configuration write access an "accepted wide permission", not a
    "regression", in the ADR, README, and spec.
  - D4 — the mitigation for config and hook planting belongs to the harness's file-operation
    permissions (OpenCode `edit` permission rules); say so in the ADR and give the README a short
    hardening note with an example. PR thread 4979712165 (ADR line 96) is treated as targeting the
    shared-repository write access bullet.
  - D5 — remove the reftable probe.
  - D6 — leave `plan.md` and `tasks/01-grant-bounded-git-access.md` as historical records.

## Approved findings

| ID | Severity | Summary | Feedback |
|---|---|---|---|
| F1 | medium | `docs/ARCHITECTURE.md` says "The launch itself adds no write access", which is false for linked worktrees, and its ownership paragraph has an orphan line | — |
| F2 | low | The integration step title says the agent records git history "without writing shared git configuration", which no assertion proves and the design no longer promises | — |
| F3 | low | `git-directory.ts` swallows every error and states a launch policy | 4984552268 |
| F4 | low | `DirectoryRole` keeps the unused `"shared git history directory"` | — |
| F5 | low | The reftable probe comment claims unit coverage that does not exist; the probe only mattered for the dropped `reftable/` grant | — |
| F6 | low | The `applyProfile` JSDoc has an orphan wrapped line and the phrase "byte-identical" | 4984530824 |
| F7 | low | Stale "bounded" wording in `nono.ts` and the integration probe names | — |
| F8 | low | ADR 0002's Context is a wall of narrative with no folder layout | 4979629942, 4979643126, 4979655454 |
| F9 | low | The ADR, README, and spec call the accepted shared git configuration write access a "regression" | 4979689291 |
| — | — | Harness-level mitigation note and README example | 4979701637, 4979712165 |

## Fix strategy

- Tasks 1–3 change TypeScript or integration tests, each with its own commit and gate.
- Task 4 corrects the architecture trust boundary text.
- Task 5 rewrites ADR 0002 for readability, wording, and the harness mitigation.
- Task 6 updates the README (wording and hardening note) and the spec wording.
- Tasks 4–6 are documentation-only and need no application checks.

## Task overview

| # | Title | Findings | Primary files | Verification | Task file |
|---|---|---|---|---|---|
| 1 | Let the caller decide what a git discovery failure means | F3, F6 | `git-directory.ts`, `apply-profile.ts` | typecheck, test, format:check | [tasks/01-caller-owns-git-discovery-failure.md](tasks/01-caller-owns-git-discovery-failure.md) |
| 2 | Remove the unused directory role and stale "bounded" wording | F4, F7 | `directory-path.ts`, `nono.ts` | typecheck, test, format:check | [tasks/02-remove-unused-role-and-stale-wording.md](tasks/02-remove-unused-role-and-stale-wording.md) |
| 3 | Tidy the linked-worktree integration scenario | F2, F5, F7 | `scenarios/linked-worktree-git.ts`, `profile-application.test.ts` | typecheck, format:check, build, test:integration | [tasks/03-tidy-linked-worktree-scenario.md](tasks/03-tidy-linked-worktree-scenario.md) |
| 4 | Correct the architecture trust boundary | F1 | `docs/ARCHITECTURE.md` | none (documentation-only) | [tasks/04-correct-architecture-trust-boundary.md](tasks/04-correct-architecture-trust-boundary.md) |
| 5 | Rewrite ADR 0002 for readability and the harness mitigation | F8, F9 | `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` | none (documentation-only) | [tasks/05-rewrite-adr-readability.md](tasks/05-rewrite-adr-readability.md) |
| 6 | Reword the README and spec, and add the hardening note | F9, D4 | `README.md`, `plans/2026-12-16-linked-worktree-git-writes/spec.md` | none (documentation-only) | [tasks/06-readme-wording-and-hardening-note.md](tasks/06-readme-wording-and-hardening-note.md) |

Dependencies: Tasks 1–3 are independent of each other. Task 5 should land before Task 6 so the README
and ADR use the same wording. Full gate after Task 3: `pnpm run typecheck`, `pnpm test`,
`pnpm run format:check`, `pnpm build`, `pnpm test:integration`.

## Feedback and finding mapping

| Item | Resolution |
|---|---|
| Thread 4959325201 (null vs undefined) | Already fixed in round 02 (`9fa2aeb`). No task. A reply to the thread is **not** part of this round; it needs separate operator approval of the exact text. |
| Thread 4984552268 / F3 | Task 1 |
| Thread 4984530824 / F6 | Task 1 (the `applyProfile` JSDoc) |
| Threads 4979629942, 4979643126, 4979655454 / F8 | Task 5 |
| Thread 4979689291 / F9 | Tasks 5 and 6 |
| Threads 4979701637, 4979712165 / D4 | Tasks 5 and 6 |
| F1 | Task 4 |
| F2, F5 | Task 3 |
| F4 | Task 2 |
| F7 | Tasks 2 and 3 (source and integration names); `plan.md` and `tasks/01-…` left as historical by decision D6 |

Not in this round (no task, no operator decision to fix or reject):

- No test covers a `worktree: "main"` result inside the scope, at `nono.ts` or `applyProfile` level.
- `nono.ts` uses `undefined` for "discovery found nothing" at the optional `gitDirectories?` input;
  it is acceptable at the `?? undefined` boundary.
- The glossary term **Shared git history** is defined but not used in code.
- Longest changed test bodies (`git-directory.test.ts`) exceed 40 lines; no readability reason is
  recorded for them.
- Reply text for thread 4959325201.
