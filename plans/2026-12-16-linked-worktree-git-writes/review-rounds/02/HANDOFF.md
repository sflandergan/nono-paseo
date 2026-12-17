# Handoff — review-fix round 02, Task 5 blocker

> Self-contained briefing for a fresh agent (e.g. brainstorming). The receiving agent should assume
> no prior conversation. Read the files named below before deciding anything.

## Task

Decide how to resolve the BLOCKED final task of review-fix round 02 for issue #3 / PR #28, then
produce an approved plan or decision that an implementer can execute. The open question is a
security/design decision, not a coding detail: **the bounded read-only git common directory makes
`git rebase` leave stale sequencer state that wedges the worktree, and Task 5 explicitly forbids
changing grants, weakening assertions, or editing docs.** The operator has expressed a preference
that conflicts with the feature's core security property; that conflict is unresolved.

## Context

Review round 02 closes review findings F1–F6 on PR #28 (`feature/3-linked-worktree-git-writes`).
Tasks 1–4 are complete and committed. Task 5 exists to prove F1: the spec, ADR 0002, and README
claim branch create/switch, `stash`, `tag`, `reset`, `rebase`/merge work in a sandboxed linked
worktree, but the integration suite previously proved only `add`, `commit`, reads, and `status`.

Task 5's approved approach was a new sandboxed scenario that runs those operations and asserts the
results with trusted git. Its own Context says a `packed-refs.lock` message can be harmless and that
a sandbox failure is "a finding about the bounded grants" — with an explicit instruction to stop
and report BLOCKED rather than change grants, assertions, or docs.

A verified finding shows the "harmless" assumption is wrong: `git rebase` under the read-only
common directory exits 0 with a correct replayed commit, but is denied when creating
`/work/source/.git/packed-refs.lock` and leaves `CHERRY_PICK_HEAD` and `AUTO_MERGE` in the
per-worktree git directory. A subsequent `git switch profile-application` then fails with
`fatal: cannot switch branch while cherry-picking`, and no in-sandbox command clears the state.
The scenario must finish on `profile-application` so later integration scenarios see the state
they expect.

## Relevant files

- `plans/2026-12-16-linked-worktree-git-writes/review-rounds/02/plan.md` — approved round plan, findings and task index.
- `plans/2026-12-16-linked-worktree-git-writes/review-rounds/02/tasks/05-prove-supported-git-operations.md` — the blocked task, with verbatim scenario code and explicit constraints.
- `plans/2026-12-16-linked-worktree-git-writes/spec.md` — supported operations; "Limitations"; "Security implications"; `## UI Design` is `ui-design: not-required`.
- `docs/adr/0002-read-only-git-access-for-linked-worktrees.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/features/profile-application.md` — documents claiming the operations work and that shared git config is read-only.
- `src/runtime-security/profile-application/nono.ts` — line 137 grants the git common directory with `--read`; this is where a grant change would land. Lines 102 and 133 are the other `--read` grants.
- `test/runtime-security/profile-application/nono.test.ts` — unit assertions that the git common directory is a read-only grant; these must change if the grant changes.
- `test/integration/scenarios/linked-worktree-git.ts` — existing scenario asserting writes to `config`, `hooks/`, `info/attributes`, and `packed-refs` are **denied**, and that `git config core.fsmonitor` fails (lines ~99–103, ~139–155, ~217–222).
- `test/integration/scenarios/linked-worktree-git-operations.ts` — new, uncommitted Task 5 scenario that fails at its last command.
- `test/integration/support/trusted-git.ts` — new, uncommitted shared helper (git outside the sandbox).
- `test/integration/profile-application.test.ts` — new step registered after `scenarioLinkedWorktreeGit`, before denied paths.
- `docs/CODING_GUIDELINES.md` — coding rules and the mandatory "Changed-code audit" enumerations.

## Current state

Branch `feature/3-linked-worktree-git-writes`, tracking `origin/feature/3-linked-worktree-git-writes`, head `17a9789` (ahead 4). Never implement on `main`.

Committed and accepted, with controller-owned verification re-run and passing:

1. `c50c8e7` — `docs: define null and undefined for absent values (#3)` (Task 1, docs only).
2. `9fa2aeb` — `refactor: return null when git directories are not discovered (#3)` (Task 2). `pnpm run typecheck`, `pnpm test` (627/627), `pnpm run format:check` all pass.
3. `a4c0675` — `test: name main worktree discovery and rewrap launch comments (#3)` (Task 3). Same checks pass, 627/627.
4. `17a9789` — `test: require a recorded git status exit code (#3)` (Task 4). `pnpm run typecheck`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration` all pass (12/12 integration steps; plugin reload/listing show `nono-paseo` `running` on the disposable daemon).

Task 5 is **uncommitted** in the working tree. Do not discard or overwrite these files:

- new `test/integration/support/trusted-git.ts`
- modified `test/integration/scenarios/linked-worktree-git.ts` (private `trustedSourceGit` removed; `trustedGit` imported and its three call sites updated)
- new `test/integration/scenarios/linked-worktree-git-operations.ts`
- modified `test/integration/profile-application.test.ts` (new step registered)

Task 5 verification status:

- `pnpm run format`, `pnpm run typecheck`, `pnpm run format:check`, `pnpm build` — all pass.
- `pnpm test:integration` — fails. Controller independently re-ran it: `tests 4, pass 2, fail 2`; the failing step is
  `a linked worktree agent can branch, stash, tag, reset, merge, and rebase`:
  `switchToProfileBranch failed in the sandboxed linked worktree: fatal: cannot switch branch while cherry-picking / Consider "git cherry-pick --quit" or "git worktree add".`

Progress checkboxes for Tasks 1–4 are already ticked in their task files. The round plan directory is untracked; it is controller state, not product code.

## What was tried

- The worker implemented Task 5 verbatim and ran the full gate; it stopped at the failing final `switch` without changing grants, assertions, or docs, as instructed.
- A controller re-run of `pnpm test:integration` reproduced the exact same failure.
- A read-only diagnostic in a throwaway container with the same image and nono grants, replaying the scripted commands one at a time, produced:

  | Step | Command | rc | `packed-refs.lock` denied | Sequencer state after |
  |---|---|---|---|---|
  | 7 | `popStash` | 0 | yes | transient `AUTO_MERGE` (cleared by step 9) |
  | 19 | `rebaseOntoFeatureBranch` | 0 | yes (twice) | `CHERRY_PICK_HEAD` + `AUTO_MERGE` remain |
  | 20 | `switchToProfileBranch` | 128 | no | still `CHERRY_PICK_HEAD` + `AUTO_MERGE` |

- In-sandbox recovery attempts under the fixture grants all failed to clear `CHERRY_PICK_HEAD`:
  `git cherry-pick --quit` (rc 0 but same denial, state remains), `git rebase --quit` (rc 128, no rebase in progress), `git reset --hard HEAD` and `git reset` (rc 0, same denial, `AUTO_MERGE` cleared but `CHERRY_PICK_HEAD` remains).
- A control run changing only the common-dir grant from `--read /work/source/.git` to `--allow /work/source/.git`: zero `packed-refs.lock` denials, no `CHERRY_PICK_HEAD`, final `git switch` rc 0 on `profile-application`, all 14 assertion checks pass.
- All earlier assertions (`assertBranchAndStash`, `assertTagResetAndMerge`, `assertRebase`) hold under the fixture grants; only `assertWorktreeBackOnProfileBranch` fails.

## Decisions

- The operator was first asked how to proceed given the verified blocker. They asked "So, we actually have a bug that a desired command fails?" and were told: yes, in practice — the rebased commit is correct and the command exits 0, but the operation leaves a wedged worktree that blocks a later `switch`; this is caused by the grant design, not the scenario code, and the spec's claim that the `packed-refs.lock` message is "harmless" is inaccurate.
- The operator then selected **"Grant common-dir writes"** — i.e. make the git common directory writable so ref transactions complete.
- **That decision is not fully confirmed.** After the choice, the consequence was surfaced: granting writes to the common directory root breaks the existing integration assertions that `config`, `hooks/`, `info/attributes`, and `packed-refs` writes are denied and that `git config core.fsmonitor` fails, and it defeats the feature's core security property (shared git config/hooks stay read-only; preventing host code execution via hooks is the whole point of the design). A confirmation question with three options was interrupted by the user, who requested this handoff instead. The brainstorming agent must treat the grant decision as **open and requiring confirmation**, not as settled.
- Third option discussed but not chosen in the first round: keep grants read-only and document the rebase/stash stale-state limitation, adapting Task 5 to assert the operations' real results and restore the worktree via trusted git for later scenarios.
- No reply to PR thread `4959325201` is part of round 02; it needs separate operator approval of exact text.

## Acceptance criteria

- [ ] A decision is recorded on whether the git common directory stays read-only or becomes writable, with the security consequence explicitly acknowledged (shared `config`, `hooks/`, `info/`, `packed-refs` become agent-writable).
- [ ] If grants stay read-only: the spec/ADR/README limitation text is corrected (the `packed-refs.lock` message is not harmless), and Task 5 is re-scoped so it can pass without weakening assertions — including how the worktree is returned to `profile-application` for later scenarios.
- [ ] If grants become writable: the approved spec, ADR 0002, README, ARCHITECTURE/feature docs, unit tests in `nono.test.ts`, and the denial assertions in `linked-worktree-git.ts` are all updated coherently; the security regression is explicitly accepted by the operator.
- [ ] The resulting plan is executable by an implementer with named files and verification commands, and does not leave Task 5's uncommitted work stranded.
- [ ] No changes are made to `main`; the existing feature branch and its four accepted commits are preserved.

## Constraints

- Work on the scoped branch `feature/3-linked-worktree-git-writes`; never on `main`; do not create a second branch or PR for this work.
- Do not revert, overwrite, or clean up changes you did not make. Task 5's uncommitted files are in-flight work.
- Prefer the smallest correct change; prefer `git mv`/`git rm` for tracked paths.
- No `Co-Authored-By` lines in commits. Use the `git-publish` skill for publication, never raw `git push` or `gh`.
- Verification baseline (`AGENTS.md`, `docs/TESTING.md`, `docs/agents/implement.md`): `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration`. Documentation-only changes need none. Plugin reload/status and real sandboxed turns must be on the disposable daemon via the integration suite.
- The changed-code audit in `docs/CODING_GUIDELINES.md` is mandatory for changed TypeScript (exported declarations, function bodies over 40 lines, file purpose/order/size, new modules and their naming rationale).
- `ui-design: not-required` — no UI gate.
- Branch deletion, `gc`, and `pack-refs` remain documented limitations; the integration reftable probe stays a diagnostic; ADR 0002 keeps its filename; the "sibling" fixture stays a plain directory.
