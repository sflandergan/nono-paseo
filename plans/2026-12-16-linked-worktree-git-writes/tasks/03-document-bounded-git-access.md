# Task 3: Document bounded git access for linked worktrees

**Objective:** Rewrite ADR 0002 in place for bounded git access and bring the ADR index, README,
architecture ownership line, and profile-application feature map in line with Tasks 1–2.

**Files:**

- Modify: `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` (replace whole file)
- Modify: `docs/adr/index.md:8`
- Modify: `README.md` (launch prefix, effective access, limitations)
- Modify: `docs/ARCHITECTURE.md:15-18` (ownership line)
- Modify: `docs/features/profile-application.md` (intro paragraph, ADR 0002 bullet)
- Test/verify: grep and link checks in Steps 1 and 4 (documentation-only; no application checks
  per `docs/TESTING.md`)

**Dependencies:** Tasks 1–2 (documents the implemented, integration-proven behavior).

**Interfaces:**

- Consumes: from Task 1, bounded grants (`--allow` git directory and existing shared git history,
  `--read` git common directory root; single `--read` without `commondir`; nothing on failed
  discovery or inside scope); from Task 2, proven `add`/`commit` success and denied common-root
  writes in a real sandboxed turn.
- Produces: rewritten `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` (same filename
  and number, new title), updated index row, README access/limitations text, ownership line, and
  feature-map wording. Later work links ADR 0002 by its existing path.

Unchanged on purpose (do not edit): `docs/contexts/runtime-security/CONTEXT.md` (the **Shared git
history** and **Shared git configuration** terms are already committed), `docs/features/index.md`, `docs/features/docker-access.md`,
ADRs 0001 and 0003, and all `src/` and `test/` files.

- [ ] **Step 1: Verify the old wording is present and the new wording absent**

Run: `grep -n "Grant read-only git access" docs/adr/0002-read-only-git-access-for-linked-worktrees.md docs/adr/index.md`

Expected: exit 0 with two matches — the ADR H1 (line 1) and the index row (line 8).

Run: `grep -rn "bounded git access" README.md docs/ARCHITECTURE.md docs/features/profile-application.md`

Expected: exit code 1, no matches.

- [ ] **Step 2: Replace ADR 0002 with the bounded-access decision**

Replace the entire contents of `docs/adr/0002-read-only-git-access-for-linked-worktrees.md` with:

````markdown
# ADR 0002 — Grant bounded git access for linked worktrees

Status: Accepted 2026-12-16. This rewrites the read-only grant recorded here on 2026-12-11 in
place (same number); it replaces that grant rather than superseding it from a new ADR.

## Context

Issue #15 reported that a sandboxed OpenCode agent in a linked git worktree could not access its
git directories, and the plugin answered with read-only grants to the git directory and git common
directory. Read-only git commands (`rev-parse`, `log`, `diff`) then worked, but local writes
(`add`, `commit`, branch create/switch, `stash`, `tag`, `reset`, `rebase`/merge) stayed denied —
unlike a repo-root workspace, whose `.git` directory already sits inside the read-write scope
grant (issue #3).

Granting the git common directory read-write would let sandboxed code rewrite the shared `config`
and plant `hooks/` that execute later on the host, outside the sandbox — exactly the trust
boundary this plugin exists to hold. The grant therefore has to be split: write access to the
state git commits into, read-only access to the common directory's root.

## Decision

Before a covered launch, the plugin inspects only the worktree directory's own `.git` on the
trusted host, under the same link-back conditions as the read-only grant: `.git` is a plain file
(not a symbolic link); its `gitdir:` pointer resolves to the git directory; the git directory
holds `HEAD` and links back to this worktree; and either its `commondir` file names a git common
directory holding `objects/` and `refs/` with the git directory exactly one level under the
common directory's `worktrees/` folder, or there is no `commondir` file and the git directory
itself holds `objects/` and `refs/`.

When the git directory has a `commondir` file (linked shape), the launch grants, in this fixed
order:

```text
--allow GIT_DIRECTORY
--read GIT_COMMON_DIRECTORY
--allow GIT_COMMON_DIRECTORY/objects
--allow GIT_COMMON_DIRECTORY/refs
--allow GIT_COMMON_DIRECTORY/logs
--allow GIT_COMMON_DIRECTORY/reftable
```

The `objects`, `refs`, `logs`, and `reftable` subdirectories hold the shared git history; each is
granted only when it is a real directory — not a symbolic link, with its canonical path equal to
`GIT_COMMON_DIRECTORY/<name>` — and that single grant is omitted otherwise. The git common
directory's root stays read-only: the shared git configuration (`config`, `hooks/`, `info/`),
`packed-refs` (shared git history that git updates through lock files in the root), other root
files, and the other worktrees' git directories under `worktrees/`. No `deny` rule is used, so the grants
enforce identically under Seatbelt (macOS) and Landlock (Linux): Landlock cannot deny inside an
allowed directory, and nono refuses to start on such a profile. Without a `commondir` file the git
directory is its own common directory holding its own `config` and `hooks/`, and keeps the single
read-only grant. A directory already inside the scope gets no argument. Any malformed or missing
input, failed check, or IO error grants nothing and never refuses the launch, as before. The
access is on by default for every qualifying opening; there is no per-project configuration surface
yet to gate it with.

The per-worktree git directory may be read-write because its writable files (`commondir`,
`gitdir`, `config.worktree`, `HEAD`, `index`, `logs/`) affect only git run in this worktree. The
agent can already redirect host git for this worktree by rewriting its own `.git` file inside the
read-write scope, so this grant adds no new host code-execution path; tampering with `gitdir` or
`commondir` fails the link-back and `worktrees/` checks on the next opening, which then grants
nothing.

Rejected alternatives:

- **nono `git` command sandbox with `@git:common-dir`.** Git itself can write configuration
  (`git config`, `-c`, aliases), so hook/config planting would be blocked only by brittle argv
  filtering, and it requires a custom profile layered on the official pack.
- **Committing outside the sandbox.** Running git on the host in an agent-writable worktree is
  itself the hook/config execution risk, and it needs a host-side tool contribution.
- **Read-write common directory with deny carve-outs for `config`/`hooks`.** Linux Landlock cannot
  deny inside an allowed directory; nono refuses to start on such a profile.

## Consequences

- Local git write operations (`add`, `commit`, branch create/switch, `stash`, `tag`, `reset`,
  `rebase`/merge) work for a sandboxed agent in a linked worktree whose git directory links back
  to the workspace, proven by the integration suite including visibility of the new commit from
  the main checkout.
- Accepted: shared-repository write access. The agent can create, move, or delete refs and create
  or corrupt objects (including `objects/info/alternates`) used by the main checkout and every
  sibling worktree — for example by writing a branch ref file directly, even though
  `git branch -f` refuses a branch checked out elsewhere. This is integrity risk, not host code
  execution; it matches the exposure a repo-root workspace already has via its scope grant.
- Held: no writes to the shared git configuration. `config`, `hooks/`, and `info/` stay
  read-only, and `git config core.fsmonitor …` fails in the sandbox; `packed-refs` stays read-only
  too.
- Unchanged: read access to the shared git history and shared git configuration, including
  credential-bearing remote URLs.
- Limitations (also in the README): branch deletion, `gc`, and `pack-refs` fail because they need
  lock files in the git common directory's root; recent git versions may print a harmless
  `packed-refs.lock` error line on ref updates while the operation still succeeds; a missing
  shared git history directory (for example no `logs/`) is not created, so operations needing
  it fail; a git directory without a `commondir` file stays read-only.
- Rollback is a plain revert. Discovery writes no state; existing openings gain the write grants
  on their next opening and already-running agents keep their launch grants until reopened.
````

- [ ] **Step 3a: Update the ADR index row**

In `docs/adr/index.md`, replace the 0002 row title `Grant read-only git access for linked
worktrees` with `Grant bounded git access for linked worktrees`. Keep the `Accepted` status and
the existing path unchanged.

- [ ] **Step 3b: Update the README launch prefix and effective-access sections**

1. Launch prefix (currently line 71): replace the bracketed segment
   `[--read GIT_DIRECTORY --read GIT_COMMON_DIRECTORY]` with
   `[--allow GIT_DIRECTORY --read GIT_COMMON_DIRECTORY --allow GIT_COMMON_DIRECTORY/objects --allow GIT_COMMON_DIRECTORY/refs --allow GIT_COMMON_DIRECTORY/logs --allow GIT_COMMON_DIRECTORY/reftable]`
   so the full line reads:

   ```text
   --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--allow GIT_DIRECTORY --read GIT_COMMON_DIRECTORY --allow GIT_COMMON_DIRECTORY/objects --allow GIT_COMMON_DIRECTORY/refs --allow GIT_COMMON_DIRECTORY/logs --allow GIT_COMMON_DIRECTORY/reftable] [--allow-unix-socket DOCKER_PROXY_SOCKET] --
   ```

2. Effective-access bullet for linked worktrees (currently lines 82–85): replace it with:

   ```markdown
   - For a linked-worktree workspace whose git directory links back to it, bounded git access
     outside `ROOT`: write access to `GIT_DIRECTORY` and to the existing shared git history
     directories of `GIT_COMMON_DIRECTORY` (`objects`, `refs`, `logs`, and `reftable` when
     present), and read-only access to the root of `GIT_COMMON_DIRECTORY` (the bracketed grants in
     the launch prefix). A git directory without a `commondir` file gains
     the single read-only `GIT_DIRECTORY` grant; a directory already inside `ROOT` gains none.
   ```

3. Additive-grants paragraph (currently lines 90–94, beginning "The read-only launch grants are
   additive."): its claim "They add no write access" is false once git grants add write access.
   Replace the whole paragraph with:

   ```markdown
   The launch grants are additive: they never remove write access already granted by the
   workspace, `/tmp`, or the pack. The `--read` grants add no write access, so write denial inside
   the OpenCode runtime directory holds only when that directory lies outside every write-capable
   grant; the tested ordinary layout places it outside them. The git `--allow` grants are bounded:
   only `GIT_DIRECTORY` and the existing shared git history directories gain write access, while
   the `GIT_COMMON_DIRECTORY` root — the shared git configuration (`config`, `hooks/`, `info/`),
   `packed-refs`, and other worktrees' git directories — stays read-only.
   ```

4. Git-operations paragraph (currently lines 96–100, beginning "Git write operations (`add`,
   `commit`, checkout, stash, …) stay denied…"): replace the whole paragraph with:

   ```markdown
   Inside the sandbox, a linked-worktree agent can run local git write operations (`add`,
   `commit`, branch create/switch, `stash`, `tag`, `reset`, `rebase`, merge) through those bounded
   grants; read operations such as `rev-parse`, `log`, and `diff` work as before, and `git status`
   also succeeds. Writing the shared git configuration stays denied — `config`, files in `hooks/`, and
   `info/attributes` cannot be written, and `git config` writes fail — so the agent cannot plant
   hooks or configuration that execute later on the host; `packed-refs` stays read-only too. The accepted
   trade-off is shared write access to history: the agent can create, move, or delete refs and
   create or corrupt objects shared with the main checkout and sibling worktrees, the same
   exposure a repo-root workspace already has. Limitations: branch deletion, `gc`, and
   `pack-refs` fail because they need lock files in the common directory's root; recent git
   versions may print a harmless `packed-refs.lock` error line on ref updates while the operation
   still succeeds; a missing shared git history directory is not created, so operations that
   need it fail; and a git directory without a `commondir` file stays read-only. A normal
   repo-root workspace keeps today's broader access, because its `.git` directory already sits
   inside `ROOT`.
   ```

- [ ] **Step 3c: Update the architecture ownership line**

In `docs/ARCHITECTURE.md`, in the nono-paseo ownership bullet, replace
`and linked-worktree git directories (read-only);` with
`and bounded git access for linked worktrees (git directory and shared git history directories
read-write, git common directory read-only);`, rewrapped to the file's 100-character line width
without splitting the phrase `bounded git access` across lines.

- [ ] **Step 3d: Update the profile-application feature map**

In `docs/features/profile-application.md`:

1. Replace the linked-worktree sentences of the intro paragraph with:

   ```markdown
   For a linked-worktree workspace whose git directory links back to it, it also grants
   bounded git access outside the scope — read-write to the git directory and the existing shared
   git history directories (`objects`, `refs`, `logs`, `reftable`), read-only to the git common
   directory root — so local git writes work while the shared git configuration stays unwritable;
   a git directory without a `commondir` file keeps a single read-only grant. Failed discovery
   grants nothing and never refuses the launch.
   ```

   Keep the paragraph's first sentences (official profile, validated scope, OpenCode runtime
   directory) and its final ownership sentence unchanged.

2. Replace the ADR 0002 bullet with:

   ```markdown
   - [ADR 0002](../adr/0002-read-only-git-access-for-linked-worktrees.md) — a linked worktree's git
     directory and existing shared git history directories are granted read-write and its git
     common directory root read-only, only when the git directory links back to the workspace, so
     the agent can commit without writing the shared git configuration; failed discovery grants
     nothing rather than refusing the launch.
   ```

- [ ] **Step 4: Verify wording, links, and scope**

Run: `grep -rn "Grant read-only git access" docs README.md`

Expected: exit code 1, no matches (old ADR title gone from ADR and index; no other doc used it).

Run: `grep -rn "bounded git access" docs/adr/0002-read-only-git-access-for-linked-worktrees.md docs/adr/index.md README.md docs/ARCHITECTURE.md docs/features/profile-application.md`

Expected: exit code 0 with at least one match in each of the five files (each prescribed text
keeps the phrase on one line). If a file has no match, fix that file's wrapping; do not change the
check.

Run: `grep -n "stay denied inside the sandbox for a" README.md`

Expected: exit code 1, no matches (the old read-only limitations paragraph is gone).

Run: `grep -n "They add no write access" README.md`

Expected: exit code 1, no matches (the old additive-grants claim is gone).

Run: `test -f docs/adr/0002-read-only-git-access-for-linked-worktrees.md && test -f docs/TESTING.md`

Expected: exit code 0 (the ADR's existing filename still resolves every index/feature/README link
to it; the filename intentionally does not change with the title).

Run: `git status --short`

Expected: exactly the five modified files — `docs/adr/0002-read-only-git-access-for-linked-worktrees.md`,
`docs/adr/index.md`, `README.md`, `docs/ARCHITECTURE.md`,
`docs/features/profile-application.md` — and nothing else; in particular
`docs/contexts/runtime-security/CONTEXT.md`, `src/`, and `test/` are unchanged. Documentation-only:
no `typecheck`/`test`/`build` run belongs to this task (`docs/TESTING.md`).

- [ ] **Step 5: Commit**

```bash
git add docs/adr/0002-read-only-git-access-for-linked-worktrees.md docs/adr/index.md README.md docs/ARCHITECTURE.md docs/features/profile-application.md
git commit -m "docs: document bounded git access for linked worktrees (#3)"
```

Expected: one commit containing only the five documentation files above.
