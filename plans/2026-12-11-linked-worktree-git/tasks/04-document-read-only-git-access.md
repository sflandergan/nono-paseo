# Task 04 — Document read-only git access

**Objective:** Record the read-only git decision and its limitation in ADR 0002, the Runtime Security glossary, the README effective-access section, and the profile-application feature map, with the README `git status` wording chosen from Task 03's probe diagnostic.

**Dependencies:** Task 03 — specifically the `linked worktree git status probe:` diagnostic JSON recorded in its task report (`exitCode`, `stdout`, `stderr`). Steps 2–5 do not depend on the probe; only the one README sentence in Step 6 does.

**Files:**

- Create: `docs/adr/0002-read-only-git-access-for-linked-worktrees.md`
- Modify: `docs/adr/index.md:5-7`
- Modify: `docs/contexts/runtime-security/CONTEXT.md:16-22`
- Modify: `README.md:61-88`
- Modify: `docs/features/profile-application.md:1-19`

**Interfaces:**

- Consumes: Task 03's probe diagnostic fields `exitCode` (number), `stdout` (string), `stderr` (string).
- Produces: the four documentation deliverables named in the spec (ADR, glossary entries, README section, feature-map note). No code or test changes.

- [ ] **Step 1: Read the probe outcome and choose the README status sentence**

From Task 03's report (or, if the report is unavailable, the body of Task 03's commit), take the `linked worktree git status probe:` JSON.

- If `exitCode` is `0` **and** `stderr` is empty, `git status` works cleanly under the read-only grants. Use sentence **A** in Step 6.
- Otherwise (non-zero exit, or a warning on stderr such as an index-refresh failure), `git status` is unreliable under the read-only grants. Use sentence **B** in Step 6.

Sentence A (exact):

```markdown
`git status` also succeeds under the read-only grants.
```

Sentence B (exact):

```markdown
`git status` may warn or fail under the read-only grants because it tries to refresh and write the index in the git directory; `rev-parse`, `log`, and `diff` are unaffected.
```

- [ ] **Step 2: Create ADR 0002**

Create `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` with exactly this content (same format as ADR 0001):

```markdown
# ADR 0002 — Grant read-only git access for linked worktrees

Status: Accepted 2026-12-11.

## Context

Issue #15 reported that a sandboxed OpenCode agent in a linked git worktree could not access its
git directories. The launch grants the workspace scope read-write, but a linked worktree's `.git` is a
file pointing at a per-worktree git directory under the main repository, whose shared git common
directory lies outside the scope. Both directories were unreachable inside the sandbox, so even
`git rev-parse` and `git log` failed. The plugin can already append repeatable `--read` launch
arguments, and nothing upstream blocks an added read grant.

The obvious fix — granting those directories read-write — would let sandboxed code rewrite the
main repository's shared `config`, `hooks`, `refs`, and `objects`. A plant there executes later on
the host, outside the sandbox, which is exactly the trust boundary this plugin exists to hold.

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

## Consequences

- Read-only git operations (`rev-parse`, `log`, `diff`, …) work for a sandboxed agent in a
  linked worktree whose git directory links back to the workspace; git write operations (`add`,
  `commit`, checkout, stash, …) remain denied there. This asymmetry with a normal repo-root
  workspace — whose `.git` directory already sits inside the read-write scope grant — is
  deliberate and is documented as a limitation in the README. `git status` behaviour under the
  read-only grants was probed in the integration suite and is described in the README; it is not
  part of the acceptance criteria either way.
- Residual exposure is accepted: read access to the same repository's full history and shared git
  configuration, which can contain credential-bearing remote URLs. This is the same exposure
  class a normal repo-root workspace already grants via the scope, narrowed here to the
  directories that link back to this workspace, with read-only access.
- A hand-written `.git` file or a `.git` symbolic link cannot aim a grant at an unrelated
  directory: without git's own link back to the worktree and its directory structure, discovery
  grants nothing.
- Rollback is a plain revert. Discovery writes no state, and repositories without a usable
  `.git` file produce byte-identical launch vectors.
```

- [ ] **Step 3: Add the ADR to the index**

In `docs/adr/index.md`, replace the single-row table body (line 7):

```markdown
| 0001 | Automatically bootstrap the missing official OpenCode pack | Accepted | [0001-automatic-official-pack-bootstrap.md](0001-automatic-official-pack-bootstrap.md) |
```

with:

```markdown
| 0001 | Automatically bootstrap the missing official OpenCode pack | Accepted | [0001-automatic-official-pack-bootstrap.md](0001-automatic-official-pack-bootstrap.md) |
| 0002 | Grant read-only git access for linked worktrees | Accepted | [0002-read-only-git-access-for-linked-worktrees.md](0002-read-only-git-access-for-linked-worktrees.md) |
```

- [ ] **Step 4: Add the glossary entries**

In `docs/contexts/runtime-security/CONTEXT.md`, insert the following two entries immediately after the **Workspace directory** entry (lines 16–18) and before the **Harness** entry. Definitions only, per the spec:

```markdown
**Git directory**:
The directory holding one worktree's git state, as reported by `git rev-parse --git-dir`. For a
linked worktree it is a per-worktree directory under the git common directory's `worktrees/`
folder, such as `<main-repository>/.git/worktrees/<name>`. It is not the workspace directory.

**Git common directory**:
The shared git state directory for a repository and its linked worktrees, as reported by
`git rev-parse --git-common-dir`, such as `<main-repository>/.git`. It holds the objects, refs,
and configuration shared by every worktree.
```

- [ ] **Step 5: Update the feature map**

In `docs/features/profile-application.md`, replace the intro paragraph (lines 3–6):

```markdown
Profile application routes covered built-in OpenCode openings through nono's official OpenCode
profile with a validated directory scope and read access to Paseo's OpenCode runtime directory.
Paseo owns workspace and agent lifecycle, nono owns profile resolution and OS enforcement, and
this plugin selects covered openings and supplies launch arguments through Paseo's hook.
```

with:

```markdown
Profile application routes covered built-in OpenCode openings through nono's official OpenCode
profile with a validated directory scope and read access to Paseo's OpenCode runtime directory.
For a linked-worktree workspace whose git directory links back to it, it also grants read-only
access to the git directory and git common directory outside the scope, so read-only git commands
work in the sandbox; failed discovery grants nothing and never refuses the launch. Paseo owns
workspace and agent lifecycle, nono owns profile resolution and OS enforcement, and this plugin
selects covered openings and supplies launch arguments through Paseo's hook.
```

In the same file's "Main Packages and Entry Points" list, replace the second bullet:

```markdown
- `src/runtime-security/profile-application/` — profile application: provider and scope
  selection, OpenCode runtime directory resolution, prerequisite checks, and nono launch
  construction.
```

with:

```markdown
- `src/runtime-security/profile-application/` — profile application: provider and scope
  selection, OpenCode runtime directory resolution, git directory resolution, prerequisite
  checks, and nono launch construction.
```

And append this bullet under "Non-obvious Decisions", after the ADR 0001 bullet:

```markdown
- [ADR 0002](../adr/0002-read-only-git-access-for-linked-worktrees.md) — a linked worktree's
  git directory and git common directory are granted read-only (never read-write), only when the
  git directory links back to the workspace; failed discovery grants nothing rather than
  refusing the launch.
```

- [ ] **Step 6: Update the README effective-access section**

In `README.md`, replace the launch-prefix block and grant list (lines 66–83) — from ```` ```text ```` after line 65 through the paragraph ending `places it outside them.` — with:

````markdown
```text
<nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--read GIT_DIRECTORY --read GIT_COMMON_DIRECTORY] --
```

Effective filesystem access is the union of:

- The official pack's own grants, including OpenCode configuration, data, state, cache, and TUI
  paths; `~/.claude`, `~/.codex`, and `~/.npm`; nono packages, profiles, and drafts; `~/.opencode`
  and `~/.agents`; and toolchain and cache groups.
- Recursive read/write access to `ROOT` and to all of `/tmp`.
- Read-only access to `OPENCODE_RUNTIME_DIRECTORY`, Paseo's
  `<PASEO_HOME>/runtime/opencode` directory.
- For a linked-worktree workspace whose git directory links back to it, read-only access to
  `GIT_DIRECTORY` and `GIT_COMMON_DIRECTORY`, its git directory and git common directory outside
  `ROOT` (the bracketed grants in the launch prefix). A git directory without a `commondir` file
  gains the single `GIT_DIRECTORY` grant; a directory already inside `ROOT` gains none.

The read-only launch grants are additive. They add no write access and do not remove write access
already granted by the workspace, `/tmp`, or the pack. Write denial inside the OpenCode runtime
directory therefore holds only when that directory lies outside every write-capable grant; the
tested ordinary layout places it outside them. The same holds for `GIT_DIRECTORY` and
`GIT_COMMON_DIRECTORY`: they are never covered by a write grant added for git access.

Git write operations (`add`, `commit`, checkout, stash, …) stay denied inside the sandbox for a
linked-worktree workspace, because its git directory and git common directory are granted
read-only; read operations such as `rev-parse`, `log`, and `diff` work. `git status` also succeeds
under the read-only grants. A normal repo-root workspace keeps today's broader access, because its
`.git` directory already sits inside `ROOT`.
````

The status sentence in the block above is sentence A from Step 1. If Step 1 chose sentence B, replace that one sentence — `` `git status` also succeeds under the read-only grants. `` — with sentence B verbatim before committing; everything else in the block is unchanged.

Note the two wording changes folded into this replacement, both required by the spec's README deliverable: the launch prefix now shows the two added read grants, and the effective-access list names them plus the linked-worktree write limitation. The sentence `It adds no write access…` from the original paragraph is generalized to cover the git directories so the section does not claim the runtime-directory caveat is the only one.

- [ ] **Step 7: Verify the documentation changes**

This task is documentation-only: per `AGENTS.md`, no application checks (`typecheck`/`test`/`build`) are required, and none are run for this commit.

Run: `ls docs/adr/0002-read-only-git-access-for-linked-worktrees.md && grep -n "0002" docs/adr/index.md docs/features/profile-application.md && grep -nE "Git directory|Git common directory" docs/contexts/runtime-security/CONTEXT.md && grep -n "GIT_DIRECTORY" README.md`
Expected: the `ls` succeeds and each `grep` prints at least one line (ADR index row, feature-map ADR bullet, both glossary entries, README grant lines). Also confirm the Step 1 sentence is present verbatim and the unchosen variant is absent: `grep -c "git status" README.md` prints `1`, and exactly one of `grep -q "git status.*also succeeds" README.md` (sentence A) or `grep -q "git status.*may warn or fail" README.md` (sentence B) succeeds, matching the probe outcome recorded in Step 1.

Read back the edited regions of all five files (`git diff`) and confirm: the ADR matches ADR 0001's format (title, `Status: Accepted 2026-12-11.`, Context/Decision/Consequences); the glossary gained definitions only; the README launch prefix shows the bracketed git grants between the runtime grant and `--`.

Changed-code audit: no TypeScript changes in this task; record "no exported declarations or function-like bodies changed" in your task report.

- [ ] **Step 8: Commit**

```bash
git add docs/adr/0002-read-only-git-access-for-linked-worktrees.md docs/adr/index.md docs/contexts/runtime-security/CONTEXT.md docs/features/profile-application.md README.md
git commit -m "docs: record read-only linked-worktree git access"
```
