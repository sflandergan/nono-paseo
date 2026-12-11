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

Before a covered launch, the plugin inspects only the scope directory's own `.git` on the trusted
host. It grants read access to the git directory and the git common directory only when all of
these hold: `.git` is a plain file, not a symbolic link, because the sandboxed agent can write
to the scope and a link could borrow another worktree's `.git` file; its `gitdir:` pointer
resolves to an existing directory; that directory holds a `HEAD` file and a `gitdir` file naming
this scope's `.git` as its owner, which git writes when it creates the worktree; and either its
`commondir` file names a git common directory holding `objects/` and `refs/` with the git
directory exactly one level under its `worktrees/` folder, or there is no `commondir` file and
the git directory itself holds `objects/` and `refs/`. Granting is read-only: no `--allow` or
`--write` argument is ever produced for git paths, and a directory already inside the scope gets
no extra argument. Any malformed or missing input, failed check, or IO error grants nothing and
never refuses the launch; the launch proceeds with today's vector. Scope selection is unchanged,
and a normal repo-root workspace keeps its existing exposure.

## Consequences

- Read-only git operations (`rev-parse`, `log`, `diff`, …) work for a sandboxed agent in a
  linked worktree whose git directory names the workspace as its owner; git write operations (`add`, `commit`, checkout, stash, …) remain
  denied there. This asymmetry with a normal repo-root workspace — whose `.git` directory already
  sits inside the read-write scope grant — is deliberate and is documented as a limitation in the
  README. `git status` behaviour under the read-only grants was probed in the integration suite
  and is described in the README; it is not part of the acceptance criteria either way.
- Residual exposure is accepted: read access to the same repository's full history and shared git
  configuration, which can contain credential-bearing remote URLs. This is the same exposure
  class a normal repo-root workspace already grants via the scope, narrowed here to the directories
  that name this workspace as their owner, with read-only access.
- A hand-written `.git` file or a `.git` symbolic link cannot aim a grant at an unrelated
  directory: without git's own back-pointer and directory structure, discovery grants nothing.
- Rollback is a plain revert. Discovery writes no state, and repositories without a usable
  `.git` file produce byte-identical launch vectors.
