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
