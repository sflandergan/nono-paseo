# Task 5 — Rewrite ADR 0002 for readability and the harness mitigation

**Objective:** Restate ADR 0002's Context as short bullets that give the gist, add a directory
layout for linked worktrees, call the shared git configuration write access an accepted wide
permission, and say the mitigation belongs to the harness's file-operation permissions.

**Findings:** F8 (PR threads 4979629942, 4979643126, 4979655454), F9 (thread 4979689291), and the
harness mitigation (threads 4979701637, 4979712165).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none; land before Task 6 so
the README and ADR use the same wording. Documentation-only: no application checks.

## Files

- Modify: `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` (the filename stays; the
  title stays "ADR 0002 — Grant git access for linked worktrees")

## Context

Operator feedback on the current ADR:

- The Context (lines 5–24) is two dense paragraphs; the original ADR used short bullets (line 8).
- It tells the story of "the first revision … tried" (line 14); write down the gist instead.
- The reader cannot follow the worktree and folder structure (line 35): `commondir`, `worktrees/`,
  and "git directory" versus "git common directory" are never shown on a concrete layout.
- Calling the shared git configuration write access a "regression" is wrong; it is an accepted wide
  permission (line 80).
- Whether git config and hooks planting is acceptable should point to the harness's own security
  configuration (line 81, and the "same here" thread 4979712165). The harness (OpenCode) offers
  file-operation permissions (`edit` rules), which can deny writes to those paths at tool level.
  They are not an OS boundary, which is why the sandbox grant alone does not cover them.

Revision history (the split-grant design and why it failed) already lives in the "Rejected
alternatives" bullet **Read-only git common directory root with read-write history
subdirectories**; the Context must not repeat it.

## Steps

- [x] **Read** the whole ADR, `docs/contexts/runtime-security/CONTEXT.md` (glossary: Git directory,
  Git common directory, Shared git configuration), and the README section "Effective filesystem
  access". Use glossary terms for the same concepts; do not invent synonyms.

- [x] **Restate the Context** as 3–5 short bullets, no paragraph longer than three lines. Cover:
  - issue #15: the sandbox blocked a linked worktree's git directories, so even reads failed; the
    plugin first granted both read-only;
  - issue #3: local git writes (`add`, `commit`, branch create/switch, `stash`, `tag`, `reset`,
    `rebase`/merge) stayed denied in a linked worktree, unlike a repo-root workspace whose `.git`
    directory sits inside the read-write scope;
  - git's ref updates lock `packed-refs` in the git common directory root, so no grant narrower
    than the whole git common directory works (Landlock cannot grant creation of one
    not-yet-existing file); the operator accepted the resulting wide permission.
  Delete the narrative of the first revision.

- [x] **Add the layout.** In or directly after the Decision section, add a short fenced `text` tree
  and a two-line explanation, for example:
  ```text
  <main-repository>/.git/                  git common directory (shared by every worktree)
  ├── objects/  refs/  packed-refs         shared git history
  ├── config  hooks/  info/                shared git configuration
  └── worktrees/<name>/                    git directory of one linked worktree
      ├── HEAD  index                      state of that worktree only
      ├── gitdir                           path back to the worktree's `.git` file
      └── commondir                        path to the git common directory (`../..`)
  <worktree>/.git                          a file: `gitdir: <main-repository>/.git/worktrees/<name>`
  ```
  Explain in one or two sentences that a linked worktree's `.git` is a file pointing at its git
  directory, that the `commondir` file marks a linked worktree, and that a git directory without a
  `commondir` file (a submodule or separate git directory) is its own git common directory.
  Check each path name against `docs/contexts/runtime-security/CONTEXT.md` and the fixture in
  `test/integration/support/fixture-worktree.ts`.

- [x] **Keep the decision content.** The Decision text, the shape table, the single
  `--allow GIT_COMMON_DIRECTORY` grant, the no-deny-rules rationale, and the Rejected alternatives
  stay. Reflow bullets only where needed for readability; do not change meaning. Replace "security
  regression" in the Context with "wide permission".

- [x] **Rename the consequence.** Replace the bullet **Accepted regression: shared git
  configuration is agent-writable.** with **Accepted: shared git configuration is agent-writable.**
  Keep the facts (rewrite `config`, plant files in `hooks/` and `info/`, host git later executes
  them), but drop the sentence "the sandbox therefore no longer contains the agent against a host
  git invocation" in favour of: the sandbox grant does not stop it; this is the same exposure a
  repo-root workspace already has.

- [x] **Add the mitigation as its own bullet** in Consequences, after the two accepted bullets, in
  one to three lines: **Mitigation lives in the harness.** Denying agent writes to the shared git
  configuration (`config`, `hooks/`, `info/`) is a file-operation permission of the harness, for
  example OpenCode `edit` rules, enforced at tool level rather than by the sandbox; the README
  shows an example. Do not describe a rule syntax in the ADR.

- [x] **Treat thread 4979712165 as targeting the shared-repository write access bullet** (refs,
  `packed-refs`, objects, other worktrees' git directories): end that bullet with "These too can be
  limited by the harness's file-operation permissions."

- [x] **Check:**
  - `grep -n -i "regression" docs/adr/0002-read-only-git-access-for-linked-worktrees.md` prints
    nothing;
  - `grep -n -i "first revision\|tried to" docs/adr/0002-read-only-git-access-for-linked-worktrees.md`
    prints nothing;
  - lines are ≤ 100 columns; `docs/adr/index.md` row for 0002 is unchanged.

- [x] **Commit:** `docs: make ADR 0002 readable and name the harness mitigation (#3)` — only the ADR
  file. No `Co-Authored-By` line.
