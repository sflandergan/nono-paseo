# Task 8 — Document the read-write git common directory

**Objective:** Bring ADR 0002, the README, and the architecture and feature docs in line with the
single read-write git common directory grant and its accepted security regression, and commit the
revised spec.

**Findings:** F1, F7.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 7 committed.

## Files

- Modify: `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` (keep the filename)
- Modify: `docs/adr/index.md`
- Modify: `README.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/features/profile-application.md`
- Commit (already revised in the working tree): `plans/2026-12-16-linked-worktree-git-writes/spec.md`

## Context

The spec at `plans/2026-12-16-linked-worktree-git-writes/spec.md` (revised 2026-12-17) is the
source of truth; read its revision note, "Decision summary", "Launch grants", "Security
implications", and "Limitations" before editing. In short:

- A linked worktree now launches with one `--allow GIT_COMMON_DIRECTORY`; no separate git
  directory or `objects`/`refs`/`logs`/`reftable` grants. A git directory without `commondir`
  keeps `--read GIT_DIRECTORY` (issue #31). Discovery checks are unchanged.
- Why: a read-only root denies `packed-refs.lock`, which git takes before deleting any ref, so
  branch/tag deletion fails and `rebase`/`cherry-pick`/`revert` exit 0 but leave pseudorefs that
  block `git switch`. Granting only the lock file is impossible under Landlock.
- Accepted regression (operator decision 2026-12-17): a linked-worktree agent can write the
  shared `config`, `hooks/`, `info/`, `packed-refs`, and other worktrees' git directories; host
  git later executes that configuration and those hooks outside the sandbox. This matches a
  repo-root workspace. Sibling worktree content stays unreadable.

## Steps

- [x] **ADR 0002:** rewrite in place. Title `Grant git access for linked worktrees`; status
  `Accepted 2026-12-16, revised 2026-12-17`. Context explains the original split and why it
  failed. Decision: discovery checks unchanged; table with the git common directory (including
  the git directory under `worktrees/`) read-write and the main-worktree case read-only. Remove
  the shared-git-history-directory rules and the per-worktree git directory rationale. Rejected
  alternatives: add "read-only root with read-write history subdirectories" and "granting only
  `packed-refs.lock`" to the existing three. Consequences: list the supported operations as
  proven by the integration suite; the accepted regression first and in plain words; accepted
  shared-repository write access; held sibling-content denial; unchanged read access including
  credential-bearing remote URLs; limitations (issue #31; branch deletion, `gc`, `pack-refs`
  unasserted); rollback.
- [x] **`docs/adr/index.md`:** update the 0002 row's title.
- [x] **`README.md`:** in the launch prefix replace the bracketed git grants with
  `[--allow GIT_COMMON_DIRECTORY]`; rewrite the linked-worktree bullet of "Effective filesystem
  access" (write access to `GIT_COMMON_DIRECTORY`, which contains `GIT_DIRECTORY`). Rewrite "Git
  in a linked-worktree workspace": **Works** (unchanged list); replace **Stays denied** with an
  **Accepted regression** bullet on the shared git configuration and hooks; keep the history
  trade-off bullet, adding `packed-refs` and other worktrees' git directories; **Limitations**
  keeps only the #31 item and notes deletion/`gc`/`pack-refs` are not asserted. Remove the
  "harmless `packed-refs.lock`" and "missing shared git history directory" items.
- [x] **`docs/ARCHITECTURE.md`** (line ~17): replace the parenthetical with "(git common directory
  read-write)" and drop "bounded".
- [x] **`docs/features/profile-application.md`:** rewrite the intro sentence (lines ~5–9) and the
  ADR 0002 bullet (lines ~26–30) to the single read-write grant and the accepted regression.
- [x] **Check for stale text:** `grep -rn -i "bounded\|shared git history director\|packed-refs.lock\|read-only to the git common\|stays denied" README.md docs/`
  → no hit describing the old grants (the glossary entries for **Shared git history** and
  **Shared git configuration** in `docs/contexts/runtime-security/CONTEXT.md` stay).
- [x] **Verification:** none (documentation-only).
- [x] **Commit:** `docs: document read-write git common directory for linked worktrees (#3)` —
  stage exactly the six files above. No `Co-Authored-By` line.
