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
