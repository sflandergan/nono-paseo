# ADR 0005 — Grant read-only access to the host's GitHub CLI configuration

Status: Accepted 2026-12-20.

## Context

Issue #32: `gh` fails inside a sandboxed agent because the official `nolabs-ai/opencode` pack does
not grant its configuration directory, so it cannot even read `config.yml`.

The issue first proposed passing a token as `GH_TOKEN` through nono's `--env-credential-map` with a
per-agent `GH_CONFIG_DIR`. Exploring that route showed:

- Paseo has no secret store, and a token in the daemon's environment cannot be configured from
  Paseo or replaced without restarting the daemon.
- The source variable of `--env-credential-map env://…` stays visible in the sandbox, and an unset
  source makes `nono run` fail.
- `gh` cannot silently mint a dedicated or scoped user token. Only GitHub App installation tokens
  can be minted silently, and they expire after one hour, which an environment variable fixed at
  launch cannot follow.

Keeping a credential out of the sandbox needs nono's proxy injection, which is tracked separately
in #33.

## Decision

The launch of a supported provider gains one read-only grant for the GitHub CLI configuration
directory. The plugin resolves it as gh does, from its own trusted process environment:
`GH_CONFIG_DIR`, then `$XDG_CONFIG_HOME/gh`, then `$HOME/.config/gh`. The directory is canonicalized
and must exist. If the directory is missing, unusable, or already inside the scope, no grant is
added and the opening is never refused.

Sandboxed `gh` uses the user's existing login. With keychain storage on macOS, it reads the
keychain item gh itself created, without a prompt. The plugin never reads, handles, logs, or writes
token material.

Rejected alternatives:

- **Environment token from a dedicated daemon variable.** This is impractical to configure from
  Paseo and impossible to replace without restarting the daemon. It also needs a source-variable
  scrub.
- **Plugin runs `gh auth token` per opening and sets `GH_TOKEN`.** This exposes the same credential
  as the read grant, but the plugin has to handle token material and run a host command.
- **GitHub App installation tokens.** These are silent and scoped, but they expire after one hour,
  so they only fit the proxy route (#33).
- **Per-agent writable `GH_CONFIG_DIR`.** It is unnecessary once the host configuration is readable,
  and it adds a write grant and archive cleanup.

## Consequences

- **Accepted: the agent can read the user's gh credential** (for example `gh auth token`) and act as
  the user on GitHub within that token's scopes. This is the exposure Paseo has without this plugin.
  It stays accepted until #33 provides credential protection.
- gh commands that read the configuration work. Commands that change the login or configuration
  (`gh auth login`, `gh auth switch`, `gh config set`) fail with a permission error.
- No new write grant.
- Limitations: a Linux or WSL2 login stored in Secret Service is not reachable from the sandbox. A
  file inside the directory that links outside it is not covered by the grant.
- Rollback is a plain revert. Running agents keep their grants until reopened.
