# Task 5 — Clarify bounded git access documentation

**Objective:** Make ADR 0002 state the decision as directories and access levels without
narrating its rewrite or using avoided glossary terms, and restructure the README's
effective-access text into bullets with the corrected ref-deletion limitation.

**Findings:** F2, F6 (thread 4953924166), F7, F8 (thread 4953943594), F9 (thread 4953502647).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 4 (the `git status`
claim kept in the README is proven there). Documentation-only: no verification gate.

## Files

- Modify: `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` (keep the filename;
  existing links depend on it)
- Modify: `README.md` (section `## Effective filesystem access`, lines ~63-119)

## Terms

Use the glossary in `docs/contexts/runtime-security/CONTEXT.md`: git directory, git common
directory, shared git history, shared git configuration, supported provider. Do not use
"covered" (listed under *Avoid* for Supported provider). A linked worktree's git directory is
read-write; a main worktree's git directory elsewhere (submodule, separate git directory —
no `commondir` file) is read-only; see issue #31.

## Steps

- [ ] **F6 — status line.** Replace lines 3-4 with `Status: Accepted 2026-12-16.`

- [ ] **F6/F7 — decision opening.** Rewrite the first Decision paragraph (line 22 onward) to
  start "Before launching a supported provider, the plugin inspects only the worktree
  directory's own `.git` on the trusted host. It grants git access only when: …" and list the
  existing conditions as bullets (`.git` is a plain file, not a symbolic link; its `gitdir:`
  pointer resolves to the git directory; the git directory holds `HEAD` and links back to this
  worktree; and either a `commondir` file names a git common directory holding `objects/` and
  `refs/` with the git directory directly under its `worktrees/` folder, or there is no
  `commondir` file and the git directory itself holds `objects/` and `refs/`). Remove "under the
  same link-back conditions as the read-only grant" and, at the failure sentence, remove
  "as before".

- [ ] **F8 — directories, not flags.** Replace the paragraph "When the git directory has a
  `commondir` file (linked shape), the launch grants, in this fixed order:" and its `text` code
  block with:

  ```markdown
  For a linked worktree (its git directory has a `commondir` file):

  | Directory | Access |
  |---|---|
  | Git directory (`<common>/worktrees/<name>`) | read-write |
  | Git common directory root, including the shared git configuration (`config`, `hooks/`, `info/`), `packed-refs`, and other worktrees' git directories | read-only |
  | Shared git history directories `objects/`, `refs/`, `logs/`, `reftable/` of the git common directory, each when it is a real directory | read-write |

  For a main worktree whose `.git` file names a git directory elsewhere (no `commondir` file, such
  as a submodule or a separate git directory), that git directory is its own git common
  directory, holding its own shared git configuration, and is read-only.
  ```

  Keep the following sentences (real-directory rule, no `deny` rule and why, inside-scope
  directories get no grant, failure grants nothing, on by default) but drop "in this fixed order"
  and any flag names (`--allow`, `--read`). Do not mention argument order in the ADR.

- [ ] **F2 — limitation wording (ADR).** In Consequences → Limitations, replace "branch deletion,
  `gc`, and `pack-refs` fail" with "deleting refs (branches and tags), `gc`, and `pack-refs`
  fail". Replace "a git directory without a `commondir` file stays read-only" with "a main
  worktree's git directory outside the workspace (submodule or separate git directory) stays
  read-only (issue #31)".

- [ ] **F9 + F2 — README bullets.** Keep the launch-prefix code block and the "Effective filesystem
  access is the union of:" list unchanged. Replace the two paragraphs starting "The launch grants
  are additive" (line ~92) and "Inside the sandbox, a linked-worktree agent can run" (line ~100)
  with this structure (keep the existing facts; do not add new ones beyond the F2 wording):

  ```markdown
  The launch grants are additive: they never remove write access already granted by the
  workspace, `/tmp`, or the pack. The `--read` grants add no write access, so write denial inside
  the OpenCode runtime directory holds only when that directory lies outside every write-capable
  grant; the tested ordinary layout places it outside them.

  Git in a linked-worktree workspace:

  - **Works:** local git writes (`add`, `commit`, branch create/switch, `stash`, `tag`, `reset`,
    `rebase`, merge) and reads (`rev-parse`, `log`, `diff`, `status`).
  - **Stays denied:** writing the shared git configuration — `config`, files in `hooks/`,
    `info/attributes`, and `git config` writes — so the agent cannot plant hooks or configuration
    that run later on the host; `packed-refs` and other worktrees' git directories stay read-only
    too.
  - **Accepted trade-off:** shared write access to history. The agent can create, move, or delete
    refs and create or corrupt objects shared with the main checkout and sibling worktrees — the
    same exposure a repo-root workspace already has.
  - **Limitations:**
    - Deleting refs (branches and tags), `gc`, and `pack-refs` fail: they need lock files in the
      git common directory's root.
    - Recent git versions may print a harmless `packed-refs.lock` error line on ref updates; the
      operation still succeeds.
    - A missing shared git history directory is not created, so operations that need it fail.
    - A submodule or separate git directory outside the workspace (a git directory without a
      `commondir` file) stays read-only, so git writes there fail
      ([#31](https://github.com/sflandergan/nono-paseo/issues/31)).

  A normal repo-root workspace keeps broader access, because its `.git` directory already sits
  inside `ROOT`.
  ```

  Also, in the "Effective filesystem access is the union of" bullet about bounded git access,
  replace "A git directory without a `commondir` file gains the single read-only
  `GIT_DIRECTORY` grant" with "A submodule or separate git directory without a `commondir` file
  gains the single read-only `GIT_DIRECTORY` grant".

- [ ] **Checks:**
  - `grep -n "covered\|rewrites\|as before\|same link-back conditions\|--allow\|--read\|fixed order" docs/adr/0002-read-only-git-access-for-linked-worktrees.md` → no matches.
  - `grep -n "Branch deletion\|branch deletion" README.md docs/adr/0002-read-only-git-access-for-linked-worktrees.md` → no matches.
  - `pnpm run format:check` passes if Markdown is in its scope (run it; it is quick).
  - `git diff --stat` lists only the two files.

- [ ] **Commit:** `docs: state bounded git access by directory and clarify limits (#3)` — only
  the two files. No `Co-Authored-By` line.
