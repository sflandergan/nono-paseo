# Task 4 — Correct the architecture trust boundary

**Objective:** Make `docs/ARCHITECTURE.md` state the git common directory write grant instead of
claiming the launch adds no write access, and remove an orphaned wrapped line.

**Findings:** F1.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none. Documentation-only: no
application checks.

## Files

- Modify: `docs/ARCHITECTURE.md`

## Context

Under "Process and trust boundary", `ARCHITECTURE.md` says "The launch itself adds no write access
and never retries unsandboxed." For a linked worktree the launch now adds one read-write grant,
`--allow GIT_COMMON_DIRECTORY` (see ADR 0002 and the README). The section also never says that
host git can later run configuration and hooks the agent wrote there. Separately, the ownership
paragraph reads "…git access for linked worktrees (git common directory\n  read-write); checking\n
prerequisites; …": the line "read-write); checking" is an orphan left by an earlier rewrap.

## Steps

- [x] **Fix the trust-boundary sentence.** Replace "The launch itself adds no write access and
  never retries unsandboxed." with wording that says: the launch never retries unsandboxed, and its
  only write grant beyond the workspace scope and `/tmp` is the git common directory of a linked
  worktree, which lets the agent write the shared git configuration and hooks that git later runs
  on the host (an accepted wide permission, see
  [ADR 0002](adr/0002-read-only-git-access-for-linked-worktrees.md)). Keep the surrounding
  sentences; reflow the paragraph to 100 columns.

- [x] **Reflow the ownership bullet.** Rewrap the `nono-paseo:` bullet so no line is a short orphan.
  Keep its content.

- [x] **Check:** `grep -n "adds no write access" docs README.md` prints nothing; the ADR link
  resolves (`ls docs/adr/0002-read-only-git-access-for-linked-worktrees.md`).

- [x] **Commit:** `docs: state the git common directory write grant in the architecture (#3)` —
  only `docs/ARCHITECTURE.md`. No `Co-Authored-By` line.
