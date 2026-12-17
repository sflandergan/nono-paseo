# Spec: Git write access for linked worktrees

Issue: [#3](https://github.com/sflandergan/nono-paseo/issues/3)

> **Revised 2026-12-17 (review round 02).** The first version granted the git common directory's
> root read-only and only its history subdirectories read-write. A sandboxed integration run proved
> that split breaks supported operations: git's files ref backend locks
> `<common>/packed-refs.lock` before deleting *any* ref, including the per-worktree pseudorefs
> (`CHERRY_PICK_HEAD`, `AUTO_MERGE`, `REBASE_HEAD`) that `rebase`, `cherry-pick`, and `revert`
> remove when they finish. The lock is denied, git ignores the failed deletion and exits 0, and the
> leftover state makes the next `git switch` fail with "cannot switch branch while cherry-picking".
> No grant narrower than the whole root fixes this: Landlock cannot grant creation of one
> not-yet-existing file. The operator chose to grant the git common directory read-write and
> explicitly accepted the security regression recorded under "Security implications".

## Goal

A sandboxed agent of a supported provider in a linked-worktree workspace can run local git write
operations — `add`, `commit`, branch create/switch, `stash`, `tag`, `reset`, `rebase`/merge —
with the same git behaviour as in a repo-root workspace, and without access to sibling worktree
content.

## Non-goals

- Fetch, push, remote credentials, or credential protection (#6).
- Protecting the shared git configuration (`config`, `hooks/`, `info/`) from a linked-worktree
  agent; this is an accepted regression (see "Security implications").
- Any change for a repo-root workspace or for a git directory without a `commondir` file
  (separate git directory, submodule); these keep today's behaviour (issue #31).
- nono command policies (`commands.git.sandbox`), dynamic `@git:*` path tokens, or a custom profile
  layered on the official pack.
- A setting to turn the access off; there is no per-project configuration surface yet (#5, #19).
- Running git on the host on the agent's behalf.

## Decision summary

The design rewrites [ADR 0002](../../docs/adr/0002-read-only-git-access-for-linked-worktrees.md)
in place (same number and filename, title "Grant git access for linked worktrees"); it is
replaced, not superseded. The access is on by default for every qualifying opening.

Rejected alternatives, recorded in the rewritten ADR:

- **Read-only git common directory root with read-write history subdirectories** (the first
  version of this design). Every ref deletion needs `packed-refs.lock` in the root, so branch and
  tag deletion fail, and `rebase`, `cherry-pick`, and `revert` leave pseudorefs behind that block
  `git switch` until removed by hand — while exiting 0.
- **Granting only `packed-refs.lock`.** Landlock rules attach to existing inodes; a lock file that
  git creates with `O_EXCL` cannot be granted on its own, and its rename over `packed-refs` needs
  write access to the root directory anyway.
- **nono `git` command sandbox with `@git:common-dir`.** Git itself can write configuration
  (`git config`, `-c`, aliases), so hook/config planting would be blocked only by brittle argv
  filtering, and it requires a custom profile on top of the official pack.
- **Committing outside the sandbox.** Running git on the host in an agent-writable worktree is
  itself the hook/config execution risk, and it needs a host-side tool contribution.
- **Read-write common directory with deny carve-outs for `config`/`hooks`.** Linux Landlock cannot
  deny inside an allowed directory; nono refuses to start on such a profile.

## Architecture

### Launch grants

When ADR 0002's discovery succeeds **and the git directory has a `commondir` file** (linked
worktree shape), the launch grants:

```
--allow GIT_COMMON_DIRECTORY
```

- Discovery requires the git directory to sit directly under `GIT_COMMON_DIRECTORY/worktrees/`,
  so this single grant covers it; no separate git directory grant is emitted.
- The whole git common directory is read-write: shared git history, shared git configuration,
  `packed-refs`, and other worktrees' git directories under `worktrees/`.
- A git directory without a `commondir` file is its own common directory; it keeps today's single
  `--read GIT_DIRECTORY` grant (issue #31).
- A git common directory already inside the scope gets no argument, as today.

### Components

- `src/runtime-security/profile-application/git-directory.ts` — discovery and validation unchanged;
  it returns the git directories by role (`worktree: "linked"` with git directory and git common
  directory, or `worktree: "main"` with git directory). The shared git history subdirectory
  discovery (`sharedGitHistoryDirectories`) is removed: nothing grants them separately any more.
- `nono.ts` — maps a linked worktree to one `--allow GIT_COMMON_DIRECTORY` and a main worktree to
  one `--read GIT_DIRECTORY`, dropping a directory inside the scope.
- `apply-profile.ts` — passes the discovered git directories to the launch; contract comment
  updated where it describes the grants.

### Data flow

`agent.open.before` → resolve scope → discover git directories (unchanged checks) → classify shape
(with/without `commondir`) → (in `nono.ts`) map shape to one grant, drop it inside scope → render
launch arguments → nono launch.

## Error handling

Unchanged from ADR 0002: any malformed or missing input, failed check, or IO error yields no git
grants at all and never refuses the opening.

## Security implications (documented in the ADR and README)

- **Accepted regression: shared git configuration is agent-writable.** A linked-worktree agent can
  rewrite the shared `config` (for example `core.fsmonitor`, `core.hooksPath`, aliases) and plant
  files in `hooks/` and `info/`. Git run later on the host — in the main checkout or any sibling
  worktree, by the user or by tools — executes that configuration and those hooks outside the
  sandbox. For linked worktrees the sandbox therefore no longer contains the agent against a host
  git invocation. This matches the exposure a repo-root workspace already has, whose `.git`
  directory sits inside the scope grant.
- **Accepted: shared-repository write access.** The agent can create, move, or delete refs,
  rewrite `packed-refs`, create or corrupt objects (including `objects/info/alternates`), and
  write other worktrees' git directories under `worktrees/`.
- **Held:** sibling worktree *content* (their checkouts outside the git common directory) stays
  unreadable.
- **Unchanged:** read access to the shared git configuration, including credential-bearing remote
  URLs.

## Limitations (documented in the README)

- A git directory without a `commondir` file stays read-only (issue #31).
- Branch/tag deletion, `gc`, and `pack-refs` are no longer blocked by the grants but are not
  asserted by the integration suite.

## Documentation changes

- Rewrite ADR 0002 in place (filename kept) and update its row in `docs/adr/index.md`.
- Update `README.md` (launch prefix, effective access, git section), `docs/ARCHITECTURE.md`
  (ownership line), and `docs/features/profile-application.md`.
- Glossary terms **Shared git history** and **Shared git configuration** in
  `docs/contexts/runtime-security/CONTEXT.md` stay; they still name what the docs describe.

## Testing expectations

Unit (`test/runtime-security/profile-application/`):

- Linked worktree: exactly one `--allow GIT_COMMON_DIRECTORY` git grant and no git `--read` grant.
- Git directory without `commondir` → single read-only grant, no write grants.
- Git common directory inside the scope → no git arguments.
- Every existing discovery failure → no git grants.

Integration (Linux Docker suite), in real sandboxed turns in a linked worktree:

- `scenarios/linked-worktree-git.ts`: `git add` and `git commit` succeed and the new commit is
  visible from the main checkout; reads and `git status` succeed; sibling worktree content is not
  readable. The denial assertions for `config`, `hooks/`, `info/attributes`, `packed-refs`, and
  `git config core.fsmonitor` are removed.
- `scenarios/linked-worktree-git-operations.ts`: branch create/switch, `stash`/`stash pop`, `tag`,
  `reset --hard`, `merge --no-ff`, and `rebase` succeed with results asserted from trusted git,
  and the worktree finishes on `profile-application` with no leftover sequencer state.
- The reftable probe stays a diagnostic.

## Rollout and migration

No state or migration. Existing linked-worktree openings gain the broader grant on their next
opening; already-running agents keep their launch grants until reopened. Rollback is a plain
revert.

## UI Design

ui-design: not-required

## Open questions

None.
