# Read-only access to the host's GitHub CLI configuration

Issue: [#32](https://github.com/sflandergan/nono-paseo/issues/32). This spec supersedes the issue's
environment-token direction (`GH_TOKEN` through `--env-credential-map` plus a per-agent
`GH_CONFIG_DIR`). Credential protection for GitHub, including scoped or dedicated tokens, is the
proxy route in [#33](https://github.com/sflandergan/nono-paseo/issues/33).

## Goal

The GitHub CLI (`gh`) works inside a sandboxed agent with the user's existing host login. Today it
fails before doing anything:

```text
failed to create root command: failed to read configuration: open ~/.config/gh/config.yml: operation not permitted
```

The launch of a supported provider gains one read-only grant for the host's GitHub CLI
configuration directory. Sandboxed `gh` then reads its `config.yml` and `hosts.yml` and obtains the
token from wherever gh stores it (on macOS, the keychain item gh itself created). gh keeps managing
the login on the host; the plugin never handles token material.

Measured on macOS (nono 0.84.0, gh 2.108.0, official `nolabs-ai/opencode` pack, keychain storage):
with `--read ~/.config/gh` added, `gh auth token` exits 0 and `gh api user` returns the login inside
the sandbox, with no keychain prompt.

## Non-goals

- Keeping the gh credential out of the sandbox, or a dedicated, scoped, or per-session token (#33).
- Token refresh. gh's OAuth tokens (`gho_`) do not expire on a timer; gh owns its login.
- Plugin-handled tokens, environment variables, plugin settings, or plugin-written files.
- `git push`/`git fetch` over HTTPS through gh as a credential helper.
- Letting the agent change the login or gh configuration (`gh auth login`, `gh auth switch`,
  `gh config set`).
- Reaching a Linux Secret Service (D-Bus) keyring from the sandbox.
- A per-project or per-workspace switch (#19).

## Domain language

- New glossary term **GitHub CLI configuration directory** (Runtime Security context): the host
  directory where `gh` keeps its settings and account login.
- The feature is part of **Profile application**; it is not **Credential protection**, which by
  definition keeps real credential material from the agent.
- Decision record: [ADR 0005](../../docs/adr/0005-read-only-github-cli-configuration.md).

## Architecture

Profile application only; Docker access and the entrypoint are unchanged.

- New module `src/runtime-security/profile-application/github-cli-configuration-directory.ts`
  resolves the GitHub CLI configuration directory and returns `DirectoryPath | null`.
- `applyProfile` resolves it and passes it to `buildNonoLaunchCommand` as a new
  `BuildNonoLaunchCommandInput` field.
- `nono.ts` emits `--read <directory>` when the value is not `null` and the directory lies outside
  the scope, reusing the existing outside-scope check. The grant sits with the other launch grants,
  before `--`.

Resulting launch prefix (bracketed grants are conditional):

```text
<nono> run --silent --profile nolabs-ai/opencode
  --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY
  [--allow GIT_COMMON_DIRECTORY] [--read GITHUB_CLI_CONFIGURATION_DIRECTORY]
  [--allow BUILDX_DIRECTORY] [--allow-unix-socket DOCKER_PROXY_SOCKET] --
```

## Data flow

1. On `agent.open.before` for a supported provider, the plugin resolves the candidate path from its
   own trusted process environment, in gh's order:
   1. `GH_CONFIG_DIR`, when set and nonempty;
   2. `$XDG_CONFIG_HOME/gh`, when `XDG_CONFIG_HOME` is set and nonempty;
   3. `$HOME/.config/gh`.
   A relative value at any step yields no grant. Agent request environment and metadata never
   select the path. The sandbox inherits the same daemon environment, so sandboxed gh looks in the
   granted directory.
2. The candidate is canonicalized (a symlinked directory, for example from a dotfiles manager,
   grants its real target) and must be an existing directory.
3. The canonical directory is emitted as a single `--read` grant unless it is inside the scope.

## Error handling

- Any failure while looking (variable unusable, path missing, not a directory, canonicalization or
  IO error) grants nothing and never refuses the opening, like git directory discovery. Nothing is
  logged; gh then fails inside the sandbox exactly as it does today.
- gh writes into the directory (`gh auth login`/`switch`/`logout`, `gh config set`) fail with a
  permission error by design. Read-only commands must not be broken by gh's incidental writes; the
  integration suite asserts this.
- A file inside the directory that is a symlink pointing outside it (for example `hosts.yml` managed
  elsewhere) is not covered by the grant; gh fails as today. Documented, not worked around.
- With Secret Service storage on Linux or WSL2, sandboxed gh reports that it is not logged in.
  `hosts.yml` storage works. Documented as a limitation.

## Security

- **Accepted exposure:** the agent can read the user's gh credential (for example `gh auth token`)
  and act as the user on GitHub within that token's scopes, over the sandbox's unrestricted network.
  This is the exposure Paseo has without the plugin, where the agent runs unsandboxed. ADR 0005
  records it as accepted until #33.
- No new write grant. The grant is read-only and limited to the one directory.
- The plugin reads no file in the directory and never sees, logs, or writes the token.

## Documentation

- `docs/contexts/runtime-security/CONTEXT.md`: the new glossary term (added with this spec).
- `docs/adr/0005-read-only-github-cli-configuration.md` and `docs/adr/index.md` (added with this
  spec).
- `README.md`: the grant in the launch prefix and the effective filesystem access list; a GitHub CLI
  paragraph stating the exposure, what works, that gh writes fail, and the Linux Secret Service and
  out-of-directory symlink limitations.
- `docs/ARCHITECTURE.md`: name the GitHub CLI configuration directory among the plugin's launch
  grants.
- `docs/features/profile-application.md`: mention the grant and link ADR 0005.

## Testing expectations

Unit tests (`test/runtime-security/profile-application/`):

- lookup order: `GH_CONFIG_DIR` wins over `XDG_CONFIG_HOME`, which wins over `HOME`; empty values
  fall through; relative values yield `null`;
- a missing path or a non-directory yields `null`; a symlinked directory resolves to its target;
- `nono.ts` emits `--read <directory>` before `--` when supplied, nothing for `null`, and nothing
  when the directory is inside the scope;
- `applyProfile` leaves `env` unchanged by this feature.

Docker integration suite (Linux; see `docs/TESTING.md`):

- the test image installs a pinned `gh` release;
- with a seeded `hosts.yml` holding a stub token (no keyring), a sandboxed turn's `gh auth token`
  prints the stub, and a read-only command that needs no network (for example `gh config get
  git_protocol`) succeeds — no GitHub network access is required;
- in the same turn `gh config set` is refused and leaves the host file unchanged;
- with no GitHub CLI configuration directory, the agent still opens and the launch carries no gh
  grant.

The macOS keychain path is verified manually; the suite does not cover it.

## Rollout and migration

- On by default for every opening of a supported provider; no configuration.
- Running agents keep their launch grants until reopened.
- Rollback is a plain revert; the feature writes no state.
- After this lands, comment on #32 that the environment-token direction was replaced by this
  design, and keep #33 as the route to credential protection.

## UI Design

ui-design: not-required

## Open questions

None.
