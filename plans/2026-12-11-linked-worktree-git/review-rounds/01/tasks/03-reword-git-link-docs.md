# Task 03 — Reword git link documentation

**Objective:** Replace the unclear "owner" wording and the `scope` wording about the discovery input across the docs, spec, plan, and task files, and make ADR 0002's Decision readable as a bullet list (F2, F3, F5).

**Dependencies:** Task 02 (names `linksBack`, `distinctOutside`, `worktreeDirectory`).

**Documentation-only:** no application checks (`AGENTS.md`). Verify by reading back each edited region and running the `grep` checks in Step 6.

## Standard phrasing (use exactly)

- Relationship: **the git directory links back to the worktree**. Explain it once where needed: a linked worktree's `.git` file points at its git directory, and git writes a `gitdir` file in that git directory holding the absolute path back to the worktree's `.git` file (git's `gitrepository-layout`, `worktrees/<id>/gitdir`).
- Short forms: "a git directory that links back to the workspace" (docs about the workspace), "links back to the worktree" (docs about discovery).
- Remove every use of "owner" in this meaning ("names the workspace as its owner", "names it as owner", "records … as its owner", "name this workspace as their owner"). Unrelated uses (for example "ownership" in `docs/ARCHITECTURE.md`, "Paseo owns …") stay.
- Do **not** touch occurrences of `scope` that mean the launch grant (`--allow <scope>`, `scope.ts`, "scope selection", `resolveWorkspaceScope`). Only the discovery input directory becomes the "worktree directory".

## Files

- Modify: `docs/adr/0002-read-only-git-access-for-linked-worktrees.md`
- Modify: `README.md`
- Modify: `docs/features/profile-application.md`
- Modify: `plans/2026-12-11-linked-worktree-git/spec.md`
- Modify: `plans/2026-12-11-linked-worktree-git/plan.md`
- Modify: `plans/2026-12-11-linked-worktree-git/tasks/01-discover-git-read-directories.md`
- Modify: `plans/2026-12-11-linked-worktree-git/tasks/04-document-read-only-git-access.md`
- Do not modify: `plans/2026-12-11-linked-worktree-git/review-rounds/`, `.agents/skills/`, `docs/contexts/runtime-security/CONTEXT.md` (no glossary term is added).

## Steps

- [ ] **1. ADR 0002 — Decision as a bullet list (F5, F2).** Replace the whole `## Decision` section (from the heading to the line before `## Consequences`) with:

```markdown
## Decision

Before a covered launch, the plugin inspects only the worktree directory's own `.git` on the
trusted host. In a linked worktree the `.git` file points at the git directory, and git writes a
`gitdir` file in that git directory holding the path back to the `.git` file. The plugin grants
read access to the git directory and the git common directory only when all of these hold:

- `.git` is a plain file, not a symbolic link, because the sandboxed agent can write to the scope
  and a link could borrow another worktree's `.git` file.
- Its `gitdir:` pointer resolves to an existing directory, the git directory.
- The git directory holds a `HEAD` file and links back to this worktree: its `gitdir` file holds
  the path back to this worktree's `.git` file.
- Either its `commondir` file names a git common directory holding `objects/` and `refs/`, with
  the git directory exactly one level under the common directory's `worktrees/` folder, or there
  is no `commondir` file and the git directory itself holds `objects/` and `refs/`.

Granting is read-only: no `--allow` or `--write` argument is ever produced for git paths, and a
directory already inside the scope gets no extra argument. Any malformed or missing input, failed
check, or IO error grants nothing and never refuses the launch; the launch proceeds with today's
vector. Scope selection is unchanged, and a normal repo-root workspace keeps its existing
exposure.
```

- [ ] **2. ADR 0002 — Consequences wording and wrap (F2, F5).** In `## Consequences`, replace the first bullet's text and re-wrap lines so none is ragged (about 100 columns). The first bullet becomes:

```markdown
- Read-only git operations (`rev-parse`, `log`, `diff`, …) work for a sandboxed agent in a
  linked worktree whose git directory links back to the workspace; git write operations (`add`,
  `commit`, checkout, stash, …) remain denied there. This asymmetry with a normal repo-root
  workspace — whose `.git` directory already sits inside the read-write scope grant — is
  deliberate and is documented as a limitation in the README. `git status` behaviour under the
  read-only grants was probed in the integration suite and is described in the README; it is not
  part of the acceptance criteria either way.
```

  In the second bullet, replace "narrowed here to the directories that name this workspace as their owner, with read-only access" with "narrowed here to the directories that link back to this workspace, with read-only access" (re-wrap as needed). In the third bullet, replace "without git's own back-pointer and directory structure" with "without git's own link back to the worktree and its directory structure".

- [ ] **3. README (F2, F5).**
  - In the "Effective filesystem access" list, replace "For a linked-worktree workspace whose git directory names it as owner, read-only access to" with "For a linked-worktree workspace whose git directory links back to it, read-only access to"; keep the rest of the bullet and re-wrap.
  - Replace the paragraph beginning "Git write operations (`add`, `commit`, checkout, stash, …)" with exactly:

```markdown
Git write operations (`add`, `commit`, checkout, stash, …) stay denied inside the sandbox for a
linked-worktree workspace, because its git directory and git common directory are granted
read-only; read operations such as `rev-parse`, `log`, and `diff` work. `git status` also succeeds
under the read-only grants. A normal repo-root workspace keeps today's broader access, because its
`.git` directory already sits inside `ROOT`.
```

- [ ] **4. Feature map (F2).** In `docs/features/profile-application.md`: replace "whose git directory names it as owner" with "whose git directory links back to it" (intro paragraph), and "only when the git directory names the workspace as its owner" with "only when the git directory links back to the workspace" (ADR 0002 bullet). Re-wrap.

- [ ] **5. Spec, plan, and task files (F2, F3).**
  - `spec.md`:
    - Line ~62 signature: `resolveGitReadDirectories(scope: DirectoryPath)` → `resolveGitReadDirectories(worktreeDirectory: DirectoryPath)`.
    - Discovery interface and algorithm (the `### Discovery` section through "Any parse, IO, or existence failure…"): replace "scope directory"/"scope" meaning the discovery input with "worktree directory", and `<scope>` with `<worktree>` (including `<scope>/.git` → `<worktree>/.git`, "resolves against `<scope>`"). Also "outside the scope" → "outside the worktree directory" and "inspecting the scope" → "inspecting the worktree directory". Leave `--allow <scope>` mentions as they are.
    - Algorithm step 3: replace "The git directory must name this workspace as its owner (all required):" with "The git directory must link back to this worktree (all required):", and "(Git creates this back-pointer for linked worktrees, …)" with "(Git creates this `gitdir` file, holding the path back to the `.git` file, for linked worktrees, …)". Rename remaining "back-pointer" mentions in the spec to "link back" / "path back to the `.git` file" as the sentence needs.
    - Grants section: "Discovery drops a candidate already within the scope" → "…already within the worktree directory".
    - Security considerations and Acceptance criteria 1, 3, 7 and Rollout: replace "names the workspace as its owner" and "name this workspace as their owner" with "links back to the workspace"/"link back to this workspace"; criterion 3 "already inside the scope" → "already inside the worktree directory"; criterion 4 "missing its back-pointer" → "missing its link back"; criterion 7 "no back-pointer to this scope" → "no link back to this worktree".
    - Testing expectations: "missing back-pointer, wrong back-pointer target" → "missing link back, wrong link-back target".
  - `plan.md`: replace "records this scope's `.git` as its owner in its `gitdir` file" (Architecture) with "links back to this worktree (its `gitdir` file holds the path back to the `.git` file)", and any "back-pointer" with the same wording.
  - `tasks/01-discover-git-read-directories.md`: its embedded code and tests mirror the old implementation. Update them to the new names: `namesWorkspaceAsOwner` → `linksBack(gitDirectory, worktreeDirectory)`, `outsideScope` → `distinctOutside`, `scope` → `worktreeDirectory` in the module code, the JSDoc wording used in task 02 of this round, and "owner" phrasing in prose and test situations ("the git directory has no back-pointer" → "the git directory has no link back to the worktree").
  - `tasks/04-document-read-only-git-access.md`: its embedded ADR, README, and feature-map text must carry the same wording as steps 1–4 above (every "owner" occurrence listed by the check in Step 6).

- [ ] **6. Verify (read-back and grep).**
  - `grep -rn "as its owner\|as owner\|as their owner\|namesWorkspace\|outsideScope" README.md docs plans src test` — no output outside `plans/2026-12-11-linked-worktree-git/review-rounds/`.
  - `grep -rn "back-pointer" README.md docs plans/2026-12-11-linked-worktree-git/spec.md plans/2026-12-11-linked-worktree-git/plan.md plans/2026-12-11-linked-worktree-git/tasks` — no output.
  - `grep -n "scope" plans/2026-12-11-linked-worktree-git/spec.md` — remaining hits refer only to the launch grant (`--allow <scope>`, `--workdir <scope>`, `scope.ts`, scope selection, "out of scope", "implementation scope"); none refers to the discovery input.
  - Read back the ADR Decision and Consequences, the README access list and write-limitation paragraph, and the feature-map paragraphs; confirm links in `docs/adr/index.md` and the feature map still resolve (`ls docs/adr`).
  - `git diff --stat` shows only the files listed above.

- [ ] **7. Commit** (documentation files only).

Commit message: `docs: say the git directory links back to the worktree and list ADR conditions`
