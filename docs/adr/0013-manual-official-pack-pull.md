# ADR 0013 — Require the user to pull the official OpenCode pack

Status: Accepted 2027-01-02.

## Context

Every launch of a supported provider needs the official OpenCode pack. Pulling it is a trusted host
operation: `nono pull` can run pack hooks and change the user's OpenCode configuration. The plugin
used to pull a missing pack on the first launch, without asking. The Paseo plugin registry requires
the user's explicit confirmation before a plugin installs software, and held back the listing for
this reason (#75).

## Decision

The plugin never pulls the pack. When the pack is missing, it refuses the launch and names the
command the user runs: `nono pull nolabs-ai/opencode`.

## Considered options

- **Pull automatically on the first launch:** we did this (ADR 0001) and dropped it. It saved one
  setup step, but enabling the plugin silently authorized pack hooks and configuration changes.
- **Ask in Paseo, then pull:** the better experience, but it needs its own interface. It is planned
  with profile management (#5).

## Consequences

- A fresh installation needs one manual command before the first sandboxed agent opens.
- An installed pack is still never updated by the plugin.
