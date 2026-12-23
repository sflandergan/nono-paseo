# Review Round 02: Docker Workspace Mounts

> **For implementation agents:** Execute the files under `tasks/` in order.

**Goal:** Fix the approved findings of the second code review of PR #45 (issue #24).

**Architecture:** The mount design of ADR 0008 does not change. Only F1 changes behaviour: an error message hides the Docker workspace volume's name in one more case.

**Tech Stack:** TypeScript on Node 26 (`node --test`), pnpm, Prettier.

## Review context

- Reviewed: PR #45, `main` `7eaf758` to `bba1499`. The only local change was the untracked directory `review-rounds/01/`.
- Authorities: [spec.md](../../spec.md), [plan.md](../../plan.md), [ADR 0008](../../../../docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md), `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`.
- The PR's open comments were checked against `bba1499`.

## Fix strategy

The behaviour fix comes first. Two refactorings that keep behaviour follow, then the tests, then comments and the README. The code in the tasks was written by reading the sources; it has not been compiled or run. Fix a mismatch the type checker finds in the smallest way.

## Operator decisions

- `ResolvedPath` stays a separate type. Its comment explains why.
- `scope` keeps its name, which matches the glossary's "directory scope". Its comment says which directory it is.
- Only duplicated parsing helpers are shared. Parsers of different formats (Docker requests, daemon replies, nono and Docker CLI output) stay where they are.

## Domain model

No new domain concept. Task 1 adds a constructor for the existing Docker workspace volume to `docker-workspace-volume.ts`. The new module `parse-json.ts` is infrastructure, named after its one job.

## Verification baseline

After every code task: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`; all exit 0. Before handoff also `pnpm build && pnpm test:integration`, and the changed-code audit from `docs/CODING_GUIDELINES.md`. No results were recorded for `bba1499`, so run the baseline once before task 1 and report failures that already exist.

Commit messages carry no `Co-Authored-By` line.

## Tasks

| # | Objective | Primary files | Verification | File |
|---|---|---|---|---|
| 1 Volume name in preparation failures | Hide the volume name before the volume is recorded | `docker-workspace-volume.ts`, `docker-workspace-mount-requests.ts` | baseline | [tasks/01-volume-name-in-preparation-failures.md](tasks/01-volume-name-in-preparation-failures.md) |
| 2 Shared helpers | One JSON parse-or-null helper and one error code check | `parse-json.ts`, `error-code.ts` users | baseline | [tasks/02-shared-helpers.md](tasks/02-shared-helpers.md) |
| 3 Reply hiding | Explain the error status check and keep the hiding in one module | `docker-workspace-mount-replies.ts`, `http-request-relay.ts` | baseline | [tasks/03-reply-hiding.md](tasks/03-reply-hiding.md) |
| 4 Mount tests | Cover the reopen reset and inside symlinks, and clarify two test names | three test files | baseline | [tasks/04-mount-tests.md](tasks/04-mount-tests.md) |
| 5 Comments and README | Explain `ResolvedPath` and `scope`, and rewrite the `ln` advice | `resolved-path.ts`, `apply-profile.ts`, `README.md` | baseline | [tasks/05-comments-and-readme.md](tasks/05-comments-and-readme.md) |

## Findings

| Finding | Severity | Summary | Source | Task |
|---|---|---|---|---|
| F1 | medium | A failed first volume lookup is reported without hiding the volume name | review | 1 |
| F2 | low | No test covers the permission reset when an agent is opened again | review | 4 |
| F3 | low | The spec's case of a source symlink inside the workspace is untested | review | 4 |
| F4 | low | JSON parse-or-null and missing-path helpers are duplicated | conversation comment 7972075729 | 2 |
| F5 | low | `status >= 400` is not explained | 5029934747 | 3 |
| F6 | low | The relay holds part of the volume hiding | 5030216984 | 3 |
| F7 | low | Two test names are unclear | 5030780037, 5030783930 | 4 |
| F8 | low | The README's `ln` advice is ambiguous | 5030829257 | 5 |
| F9 | low | The reason for `ResolvedPath` is not documented | 5030556386 | 5 |
| F10 | low | The comment on `scope` does not say which directory it is | 5030572409 | 5 |

## No task in this round

| Item | Reason |
|---|---|
| Merging the other JSON parsers (7972075729) | They read different formats. The agent's saved file is already parsed in one module since `16ddea6`. |
| Skipped CI, missing Linux and macOS results, changed-code audit | Evidence gaps, not defects. Close them at handoff. |
| PR title | It still announces a specification. Update it when the branch is published. |
