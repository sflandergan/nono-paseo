# Require a manual pull of the official OpenCode pack

Issue: [#75](https://github.com/sflandergan/nono-paseo/issues/75)

## Goal

The plugin never runs `nono pull`. When the official OpenCode pack is missing, it refuses the launch
and tells the user which command to run. This removes the blocker for the Paseo registry listing
([getpaseo/plugins#8551](https://github.com/getpaseo/plugins/pull/8551)).

## Non-goals

- Downloading the pack from within Paseo after confirmation (#5).
- Selecting or managing profiles (#5), or narrowing the pack's grants (#7).
- Updating an installed pack, or checking its version.
- Changing how an installed but unusable profile is reported.

## Behavior

| Pack state | Result |
|---|---|
| Installed and usable | The launch continues as today. |
| Missing | The launch is refused with the message below. |
| Installed but unusable, or the check fails | The launch is refused with today's messages. |
| Check cancelled or out of time | The launch stops as today. |

The message for a missing pack:

> The official OpenCode pack "nolabs-ai/opencode" is not installed. Run "nono pull
> nolabs-ai/opencode" on the Paseo daemon's host as the user that runs the daemon, then open the
> agent again. The pull can run pack hooks and change your OpenCode configuration.

The result is not cached. After the user pulls the pack, the next launch works without reloading the
plugin.

Every platform behaves the same. On macOS, the launch applies the OpenCode Playwright profile, a
file the plugin writes that extends the official OpenCode profile. It is not a pack of its own, so
the official OpenCode pack is the only one the user pulls. The check covers that pack directly and
runs before the profile file is written, so a refused launch writes no file.

The check must stay on `nono profile show`, before any other nono command that uses the profile. With
nono 0.84.0, `profile show` only reports a missing pack, but `nono why` and `nono run` offer to
install it, for both profiles. Without a terminal they fail, unless `NONO_AUTO_MIGRATE=1` is set,
which nono documents as installing without asking. The plugin never sets that variable. These
commands run only after the check has passed, so this matters only if the pack disappears in between
and the user has set the variable; the plugin adds no safeguard for that case. A launch never
continues without nono.

## Architecture

All source changes stay in `src/runtime-security/profile-application/`:

- **`opencode-pack.ts`:** `ensureOpenCodePack` becomes `checkOpenCodePack`, because it no longer
  changes anything. It runs `nono profile show nolabs-ai/opencode --json` once. The pull, the
  recheck, the pull timeout, and the sharing of concurrent pulls are removed. The options type is
  renamed to match.
- **`prepare-opencode-profile.ts`:** calls the renamed function; its comment no longer says that it
  ensures the pack.

Data flow: `agent.open.before` → `applyProfile` → `prepareOpenCodeProfile` → `checkOpenCodePack`. An
error rejects the opening, as today.

## Testing

Unit tests in `opencode-pack.test.ts`:

- A missing pack is refused with the message above, and `nono profile show` is the only nono call.
- After a refusal, the check succeeds once the pack is installed.
- The tests for an installed, unusable, unreadable, and cancelled check stay.
- The tests for the automatic pull are removed.

`prepare-opencode-profile.test.ts`: the macOS case for a failed pull becomes a refusal for a missing
pack, and its fake nono no longer handles `pull`. It still proves that no profile file is written.

The integration scenario `missing-nono-pack.ts`:

1. Remove the pack and open an agent. The opening fails with the message, the pack is still missing,
   and no OpenCode server was started for it.
2. Pull the previously installed pack version in the container, without reloading the plugin.
3. Open an agent. Its OpenCode server runs under nono.

The pack is restored even when a step fails.

Run `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, and
`pnpm test:integration`.

## Documentation

- **ADRs:** ADR 0013 replaces ADR 0001 (done with this spec).
- **Glossary:** adds "Official OpenCode pack" (done with this spec).
- **`OVERVIEW.md`:** the "Automatic pack pull" section is removed. The prerequisites gain the pack,
  its command, and a note that the pull can run pack hooks and change the OpenCode configuration.
- **`README.md`:** the pack becomes a prerequisite with the same information; the automatic pull and
  the link to ADR 0001 are removed.
- **`docs/ARCHITECTURE.md`, `docs/features/profile-application.md`, `docs/features/index.md`:**
  describe a check instead of a pull, and link to ADR 0013 where they linked to ADR 0001.
- **`docs/RELEASING.md`:** the entry about the reviewer objecting to the automatic pull is removed.

## Rollout

- This pull request also sets the version in `package.json` to 0.2.0. The release includes the
  container label fix (#63), which is already on `main`.
- Users with the pack installed notice no change. A fresh installation needs the manual command. The
  release notes list this as a breaking change.
- After the merge, the maintainer releases 0.2.0 as described in `docs/RELEASING.md`, then posts the
  npm version on getpaseo/plugins#8551.

## UI Design

```text
ui-design: not-required
```

Only the text of an existing launch error changes.

## Open questions

None.
