# Profile application feature map

Profile application launches supported providers through nono with a profile and a validated
directory scope.

## Profile

- **macOS:** the OpenCode Playwright profile, rewritten on every opening at
  `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`.
- **Other platforms:** the official OpenCode profile; no profile file is written.
- **Official OpenCode pack:** always checked, because both profiles need it; a missing pack
  refuses the opening.
- **Docker workspace mounts:** judged by the denied paths of the profile the agent runs with.

Browser tests on macOS have two requirements:

- Chromium runs with `--no-sandbox`, which Playwright passes by default.
- The full Chrome for Testing build needs `--disable-gpu` for screenshots.

## Filesystem grants

- **Scope:** read-write access to the workspace directory, or to the requested directory for an
  agent without a workspace.
- **OpenCode runtime directory:** read-only.
- **Git common directory:** read-write, for a linked worktree whose git directory links back to the
  workspace. The agent can therefore rewrite the shared git configuration and plant hooks that git
  later runs on the host.
- **Git directory without a `commondir` file:** read-only.
- **GitHub CLI configuration directory:** read-only when it lies outside the scope, so sandboxed
  `gh` can use the user's login.

## Failures

- **The profile file cannot be written or resolved:** one warning, and the launch uses the official
  OpenCode profile.
- **The Paseo home is missing or invalid:** the opening is refused.
- **nono is missing, or the official OpenCode pack cannot be checked:** the opening is refused.
- **nono rejects the profile:** the launch fails and is never retried unsandboxed.
- **Git or GitHub CLI discovery fails:** nothing is granted and the launch continues.

## Ownership

- **Paseo:** workspace and agent lifecycle.
- **nono:** profile resolution and OS enforcement.
- **This plugin:** which openings are sandboxed, their profile, and their launch arguments.

## Main Packages and Entry Points

- `src/index.server.ts` — server entrypoint registering the `agent.open.before` hook.
- `src/runtime-security/profile-application/` — profile application: provider and scope
  selection, OpenCode runtime directory resolution, git directory resolution, GitHub CLI
  configuration directory resolution, prerequisite checks, and nono launch construction.
- `src/runtime-security/profile-application/prepare-opencode-profile.ts` — checks the official
  OpenCode pack, chooses the profile for the platform, writes it on macOS, and falls back to the
  official OpenCode profile when that write fails.
- `src/runtime-security/profile-application/opencode-pack.ts` — checks the official OpenCode pack
  and refuses the opening when it is missing.
- `src/runtime-security/profile-application/opencode-profile.ts` — the official OpenCode pack
  name and the profiles a launch can apply.
- `src/runtime-security/profile-application/opencode-playwright-profile.ts` — the OpenCode
  Playwright profile's content: the official OpenCode pack plus the one Mach-registration rule for
  Playwright's Chromium browsers.
- `src/runtime-security/profile-application/opencode-playwright-profile-file.ts` — the profile
  file's location and writing.

## Non-obvious Decisions

- [ADR 0002](../adr/0002-read-only-git-access-for-linked-worktrees.md) — a linked worktree's git
  common directory is granted read-write, only when the git directory links back to the
  workspace, accepting that the agent can rewrite the shared git configuration and plant hooks
  that git later runs on the host; failed discovery grants nothing rather than refusing the
  launch.
- [ADR 0005](../adr/0005-read-only-github-cli-configuration.md) — the host's GitHub CLI
  configuration directory is granted read-only so sandboxed `gh` works with the user's login,
  accepting that the agent can read the credential until #33 provides credential protection.
- [ADR 0009](../adr/0009-opencode-playwright-profile-on-macos.md) — macOS launches use a
  plugin-owned profile so Playwright's Chromium browsers can start; WebKit, other browsers, and GPU
  access are not covered.
- [ADR 0013](../adr/0013-manual-official-pack-pull.md) — the plugin never pulls the official
  OpenCode pack; a missing pack refuses the opening and names the manual
  `nono pull nolabs-ai/opencode` command, because the pull is trusted host execution that can run
  pack hooks and change OpenCode configuration.
