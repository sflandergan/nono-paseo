# ADR 0002 — Grant git access for linked worktrees

Status: Accepted 2026-12-16, revised 2026-12-17.

## Context

- Issue #15: the sandbox blocked a linked worktree's git directories, so even reads failed; the
  plugin first granted both read-only.
- Issue #3: local git writes (`add`, `commit`, branch create/switch, `stash`, `tag`, `reset`,
  `rebase`/merge) stayed denied in a linked worktree, unlike a repo-root workspace whose `.git`
  directory sits inside the read-write scope.
- Git's ref updates lock `packed-refs` in the git common directory root, so no grant narrower than
  the whole git common directory works (Landlock cannot grant creation of one not-yet-existing
  file). The operator accepted the resulting wide permission.

## Decision

Layout of a linked worktree and its git directories:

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

A linked worktree's `.git` is a file pointing at its git directory; the `commondir` file marks a
linked worktree. A git directory without a `commondir` file (a submodule or separate git
directory) is its own git common directory.

Before launching a supported provider, the plugin inspects only the worktree directory's own
`.git` on the trusted host. It grants git access only when:

- `.git` is a plain file, not a symbolic link;
- its `gitdir:` pointer resolves to the git directory;
- the git directory holds `HEAD` and links back to this worktree;
- either a `commondir` file names a git common directory holding `objects/` and `refs/` with the
  git directory directly under its `worktrees/` folder, or there is no `commondir` file and the
  git directory itself holds `objects/` and `refs/`.

| Shape | Directory | Access |
|---|---|---|
| Linked worktree (git directory has a `commondir` file) | Git common directory, which contains the git directory under its `worktrees/` folder, the shared git history, `packed-refs`, and the shared git configuration (`config`, `hooks/`, `info/`) | read-write |
| Main worktree (no `commondir` file; submodule or separate git directory) | Its own git directory | read-only |

For a linked worktree the launch emits the single grant `--allow GIT_COMMON_DIRECTORY`. Discovery
requires the git directory to sit directly under `GIT_COMMON_DIRECTORY/worktrees/`, so this one
grant covers it; no separate git directory grant is emitted. A git directory without a
`commondir` file is its own common directory and keeps the single `--read GIT_DIRECTORY` grant
(issue #31). A git common directory already inside the scope gets no grant.

No `deny` rule is used, so the grants enforce identically under Seatbelt (macOS) and Landlock
(Linux): Landlock cannot deny inside an allowed directory, and nono refuses to start on such a
profile. Any malformed or missing input, failed check, or IO error grants nothing and never
refuses the launch. The access is on by default for every qualifying opening; there is no
per-project configuration surface yet to gate it with.

Rejected alternatives:

- **Read-only git common directory root with read-write history subdirectories** (the first
  version of this design). Every ref deletion needs `packed-refs.lock` in the root, so branch and
  tag deletion fail, and `rebase`, `cherry-pick`, and `revert` leave pseudorefs behind that block
  `git switch` until removed by hand — while exiting 0.
- **Granting only `packed-refs.lock`.** Landlock rules attach to existing inodes; a lock file
  that git creates with `O_EXCL` cannot be granted on its own, and its rename over `packed-refs`
  needs write access to the root directory anyway.
- **nono `git` command sandbox with `@git:common-dir`.** Git itself can write configuration
  (`git config`, `-c`, aliases), so hook/config planting would be blocked only by brittle argv
  filtering, and it requires a custom profile layered on the official pack.
- **Committing outside the sandbox.** Running git on the host in an agent-writable worktree is
  itself the hook/config execution risk, and it needs a host-side tool contribution.
- **Read-write common directory with deny carve-outs for `config`/`hooks`.** Linux Landlock cannot
  deny inside an allowed directory; nono refuses to start on such a profile.

## Consequences

Some of the risks below can be mitigated through the harness's security model: its file-operation
permissions can deny direct writes to the shared git configuration (`config`, `hooks/`, `info/`),
`packed-refs`, refs, objects, and other worktrees' git directories. Writes made by git itself
through the shell are not covered by file-operation permissions.

- Local git operations work for a sandboxed agent in a linked worktree whose git directory links
  back to the workspace, as proven by the integration suite: `add`, `commit` (with the new commit
  visible from the main checkout), branch create/switch, `stash`/`stash pop`, `tag`, `reset --hard`,
  `merge --no-ff`, and `rebase` (finishing on `profile-application` with no leftover sequencer
  state), plus reads (`rev-parse`, `log`, `diff`, `status`). Sibling worktree content is not
  readable.
- **Accepted: shared git configuration is agent-writable.** A linked-worktree agent can rewrite
  the shared `config` (for example `core.fsmonitor`, `core.hooksPath`, aliases) and plant files in
  `hooks/` and `info/`. Git run later on the host — in the main checkout or any sibling worktree,
  by the user or by tools — executes that configuration and those hooks outside the sandbox. The
  sandbox grant does not stop it; this is the same exposure a repo-root workspace already has.
- **Accepted: shared-repository write access.** The agent can create, move, or delete refs, rewrite
  `packed-refs`, create or corrupt objects (including `objects/info/alternates`), and write other
  worktrees' git directories under `worktrees/`.
- **Mitigation lives in the harness.** Denying agent writes to the shared git configuration
  (`config`, `hooks/`, `info/`) is a file-operation permission of the harness, for example OpenCode
  `edit` rules, enforced at tool level rather than by the sandbox.
- **Held:** sibling worktree content (their checkouts outside the git common directory) stays
  unreadable.
- **Unchanged:** read access to the shared git configuration, including credential-bearing remote
  URLs.
- Limitations: a git directory without a `commondir` file — a main worktree's
  git directory outside the workspace, such as a submodule or separate git directory — stays
  read-only (issue #31). Branch and tag deletion, `gc`, and `pack-refs` are no longer blocked by
  the grants but are not asserted by the integration suite.
- Rollback is a plain revert. Discovery writes no state; existing linked-worktree openings gain
  the broader grant on their next opening, and already-running agents keep their launch grants
  until reopened.
