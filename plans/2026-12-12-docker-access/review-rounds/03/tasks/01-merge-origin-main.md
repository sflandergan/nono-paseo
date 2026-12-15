# 01 — Merge origin/main

**Objective:** The branch contains `origin/main`'s guideline change (#25, `86783fa`), so every
later task in this round follows the merged `docs/CODING_GUIDELINES.md`.

**Branch:** `feature/14-docker-access`.

**Findings:** none (operator decision D8).

**Dependencies:** none.

**Files (expected to change through the merge):** `docs/CODING_GUIDELINES.md`,
`docs/agents/brainstorm.md`, `docs/agents/planner.md`, `docs/agents/review-plan.md`.

## Context

`origin/main` gained one commit after this branch split: `86783fa docs: require tactical DDD in
agent guidance (#25)`. It rewrites "Domain language and structure" in `docs/CODING_GUIDELINES.md`:
domain names use glossary terms, infrastructure names say their single job, grouping names
(`rules`, `decisions`, `references`, `helpers`, `utils`, `state`, `handling`, …) are banned,
identifiers and validated values are branded value objects and never plain `string` in exported
signatures, each domain rule lives once with its concept, the domain core has no I/O, and the
entrypoint composes features. It also adds a "Changed-code audit" item: each new module and
exported type with the glossary term or effect it is named after.

This branch added a "File organisation" section to the same file (round 02, task 01) and changed
the "Changed-code audit" list. Both changes must survive.

## Steps

- [ ] **Step 1: Fetch and merge.**
  ```bash
  git fetch origin
  git merge --no-ff origin/main -m "chore: merge origin/main to adopt the tactical DDD guidelines"
  ```
  Expected: a conflict in `docs/CODING_GUIDELINES.md` only, or a clean merge.

- [ ] **Step 2: Resolve `docs/CODING_GUIDELINES.md`.** Keep `origin/main`'s "Domain language and
  structure" section verbatim. Keep this branch's "Package commands" Prettier bullet and its whole
  "File organisation" section. In "Changed-code audit", keep all items from both sides: the
  exported declarations, the bodies over 40 lines, each changed file's purpose/order/size note
  (this branch), and each new module and exported type with its glossary term or effect (#25).
  Do not reword anything else; task 14 clarifies the "File organisation" bullets.

- [ ] **Step 3: Check nothing else conflicts.** `git status` shows no unmerged paths. `git diff
  HEAD~1 --stat` lists only the four documentation files above.

- [ ] **Step 4: Commit the merge** (if Step 1 stopped on a conflict):
  ```bash
  git add docs/CODING_GUIDELINES.md
  git commit --no-edit
  ```

## Verification

Documentation-only merge: no application checks. Confirm `git log --oneline -3` shows the merge
commit with `86783fa` as its second parent.
