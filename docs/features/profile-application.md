# Profile application feature map

Profile application routes covered built-in OpenCode openings through nono's official OpenCode
profile with a validated directory scope and read access to Paseo's OpenCode runtime directory.
Paseo owns workspace and agent lifecycle, nono owns profile resolution and OS enforcement, and
this plugin selects covered openings and supplies launch arguments through Paseo's hook.

## Main Packages and Entry Points

- `src/index.server.ts` — server entrypoint registering the `agent.open.before` hook.
- `src/runtime-security/profile-application/` — profile application: provider and scope
  selection, OpenCode runtime directory resolution, prerequisite checks, and nono launch
  construction.

## Non-obvious Decisions

- [ADR 0001](../adr/0001-automatic-official-pack-bootstrap.md) — a missing official pack is
  pulled once on the first covered launch and never updated when already installed; a failed
  pull or recheck fails the launch closed.
