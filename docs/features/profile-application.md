# Profile application feature map

Profile application routes openings of supported providers through nono's official OpenCode
profile with a validated directory scope and read access to Paseo's OpenCode runtime directory.
For a linked-worktree workspace whose git directory links back to it, it also grants
bounded git access outside the scope — read-write to the git directory and the existing shared
git history directories (`objects`, `refs`, `logs`, `reftable`), read-only to the git common
directory root — so local git writes work while the shared git configuration stays unwritable;
a git directory without a `commondir` file keeps a single read-only grant. Failed discovery
grants nothing and never refuses the launch. Paseo owns
workspace and agent lifecycle, nono owns profile resolution and OS enforcement, and this plugin
selects the openings of supported providers and supplies launch arguments through Paseo's hook.

## Main Packages and Entry Points

- `src/index.server.ts` — server entrypoint registering the `agent.open.before` hook.
- `src/runtime-security/profile-application/` — profile application: provider and scope
  selection, OpenCode runtime directory resolution, git directory resolution, prerequisite
  checks, and nono launch construction.

## Non-obvious Decisions

- [ADR 0001](../adr/0001-automatic-official-pack-bootstrap.md) — a missing official pack is
  pulled once on the first launch of a supported provider and never updated when already
  installed; a failed pull or recheck fails the launch closed.
- [ADR 0002](../adr/0002-read-only-git-access-for-linked-worktrees.md) — a linked worktree's git
  directory and existing shared git history directories are granted read-write and its git
  common directory root read-only, only when the git directory links back to the workspace, so
  the agent can commit without writing the shared git configuration; failed discovery grants
  nothing rather than refusing the launch.
