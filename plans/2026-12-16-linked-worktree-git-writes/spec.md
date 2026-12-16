# Spec: Bounded git write access for linked worktrees

Issue: [#3](https://github.com/sflandergan/nono-paseo/issues/3)

## Goal

A sandboxed agent of a supported provider in a linked-worktree workspace can run local git write
operations — `add`, `commit`, branch create/switch, `stash`, `tag`, `reset`, `rebase`/merge —
without gaining write access to the git common directory's configuration, hooks, or other
host-executed state, and without access to sibling worktree content.

## Non-goals

- Fetch, push, remote credentials, or credential protection (#6).
- Branch deletion, `gc`, and `pack-refs`; they need the git common directory's root (see
  Limitations).
- Any change for a repo-root workspace or for a git directory without a `commondir` file
  (separate git directory, submodule); these keep today's behaviour.
- nono command policies (`commands.git.sandbox`), dynamic `@git:*` path tokens, or a custom profile
  layered on the official pack.
- A setting to turn the access off; there is no per-project configuration surface yet (#5, #19).
- Running git on the host on the agent's behalf.

## Decision summary

The design rewrites [ADR 0002](../../docs/adr/0002-read-only-git-access-for-linked-worktrees.md)
in place (same number, new title such as "Grant bounded git access for linked worktrees"); it is
replaced, not superseded. The access is on by default for every qualifying opening.

Rejected alternatives, recorded in the rewritten ADR:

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
--allow GIT_DIRECTORY
--read  GIT_COMMON_DIRECTORY
--allow GIT_COMMON_DIRECTORY/objects
--allow GIT_COMMON_DIRECTORY/refs
--allow GIT_COMMON_DIRECTORY/logs
--allow GIT_COMMON_DIRECTORY/reftable
```

- The git common directory's `objects`, `refs`, `logs`, and `reftable` subdirectories are its
  shared git history directories. Each is granted only when it is a real directory: not a
  symbolic link, and its canonical path equals `GIT_COMMON_DIRECTORY/<name>`. Otherwise that
  single grant is omitted.
- The git common directory's root stays read-only: the shared git configuration (`config`,
  `hooks/`, `info/`), `packed-refs` (shared git history that git updates through lock files in the
  root), other root files, and `worktrees/<other>`. No `deny` rule is used, so the grants enforce
  identically under Seatbelt (macOS) and Landlock (Linux).
- A git directory without a `commondir` file is its own common directory and holds its own
  `config` and `hooks/`; it keeps today's single `--read GIT_DIRECTORY` grant.
- Any directory already inside the scope gets no argument, as today.
- Argument order is fixed: git directory, git common directory, then shared git history
  directories in the order `objects`, `refs`, `logs`, `reftable`.

### Why the per-worktree git directory may be read-write

Its writable files (`commondir`, `gitdir`, `config.worktree`, `HEAD`, `index`, `logs/`) affect
only git run in this worktree. The agent can already redirect host git for this worktree by
rewriting its own `.git` file inside the read-write scope, so this grant adds no new host code
execution path. Tampering with `gitdir` or `commondir` fails ADR 0002's link-back and `worktrees/`
checks on the next opening, which then grants nothing.

### Components

- `src/runtime-security/profile-application/git-directory.ts` — discovery and validation unchanged;
  it resolves git directories only and returns them by role (git directory, git common directory,
  shared git history directories, and the shape with or without `commondir`) instead of a list of
  read directories. It does not decide launch access. Validated paths stay `DirectoryPath` value
  objects.
- `nono.ts` — maps each role to `--allow` or `--read`, drops directories inside the scope, and
  renders them in the fixed order above.
- `apply-profile.ts` — passes the discovered git directories to the launch and updates the
  `applyProfile` contract comment.

### Data flow

`agent.open.before` → resolve scope → discover git directories (unchanged checks) → classify shape
(with/without `commondir`) → collect existing shared git history directories → (in `nono.ts`)
map roles to flags, drop directories inside scope → render launch arguments → nono launch.

## Error handling

Unchanged in spirit from ADR 0002: any malformed or missing input, failed check, or IO error yields
no git grants at all and never refuses the opening. A single missing or symlinked shared git
history directory omits only that grant; git then fails visibly for operations that need it.

## Security implications (documented in the ADR and README)

- **Accepted: shared-repository write access.** The agent can create, move, or delete refs and
  create or corrupt objects (including `objects/info/alternates`) used by the main checkout and
  every sibling worktree — for example by writing a branch ref file directly, even though
  `git branch -f` refuses a branch checked out elsewhere. This is integrity risk, not host code
  execution; it matches the exposure a repo-root workspace already has.
- **Held: no writes to the shared git configuration.** `config`, `hooks/`, and `info/` stay
  read-only; `packed-refs` stays read-only too.
- **Unchanged:** read access to the shared git history and shared git configuration, including
  credential-bearing remote URLs.

## Limitations (documented in the README)

- Branch deletion, `gc`, and `pack-refs` fail: they need lock files in the git common directory's
  root.
- Recent git versions print a harmless `error: Unable to create '…/packed-refs.lock'` line on ref
  updates; the operation still succeeds.
- If a shared git history directory is missing (e.g. no `logs/`), it is not created and
  operations that need it fail.
- A git directory without a `commondir` file stays read-only.

## Documentation changes

- Rewrite ADR 0002 in place and update its row in `docs/adr/index.md`.
- Update `README.md` (launch prefix, effective access, limitations), `docs/ARCHITECTURE.md`
  (ownership line), and `docs/features/profile-application.md`.
- Glossary: **Shared git history** and **Shared git configuration** in
  `docs/contexts/runtime-security/CONTEXT.md`, committed before implementation.

## Testing expectations

Unit (`test/runtime-security/profile-application/`):

- Linked worktree: git directory read-write, git common directory read-only, every existing shared
  git history directory read-write, in the fixed order.
- `reftable/` present → granted; absent → omitted.
- A shared git history directory that is a symbolic link or missing → only that grant omitted.
- Git directory without `commondir` → single read-only grant, no write grants.
- Directories inside the scope → no arguments.
- Every existing discovery failure → no git grants.

Integration (Linux Docker suite, `test/integration/scenarios/linked-worktree-git.ts`), in a real
sandboxed turn in a linked worktree:

- `git add` and `git commit` succeed, and the new commit is visible from the main checkout.
- Writing the common `config`, a file in `hooks/`, `info/attributes`, and `packed-refs` is denied,
  and `git config core.fsmonitor …` fails.
- Sibling worktree content is not readable.
- A reftable repository: `git commit` succeeds in a linked worktree, if the image's git supports
  reftable; otherwise this case is covered by unit tests only and the gap is stated.

Branch deletion and `gc` are documented, not asserted, because their output varies by git
version.

## Rollout and migration

No state or migration. Existing linked-worktree openings gain the write grants on their next
opening; already-running agents keep their launch grants until reopened. Rollback is a plain
revert.

## UI Design

ui-design: not-required

## Open questions

None.
