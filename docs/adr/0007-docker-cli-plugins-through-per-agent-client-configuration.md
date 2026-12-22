# ADR 0007 — Expose the host's compose and buildx Docker CLI plugins through a per-agent Docker client configuration directory

Status: Accepted 2026-12-21.

## Context

Issues #36, #37, #38, and #40: inside the sandbox, `docker compose` and `docker buildx` are
"unknown command" on hosts whose Docker CLI plugins live outside Linux system plugin directories,
such as macOS Docker Desktop (`~/.docker/cli-plugins` symlinks into `/Applications/Docker.app`) or
Homebrew installs configured through `cliPluginsExtraDirs`. ADR 0004 pointed `DOCKER_CONFIG` at the
per-agent buildx directory, which has no `cli-plugins/`, and the nono profile denies reading
`~/.docker/cli-plugins` anyway. `DOCKER_CONFIG` was also set only when the buildx builder
definition existed, so the legacy-builder fallback had no writable client configuration.

Granting `~/.docker/cli-plugins` would fit only the Docker Desktop layout and expose every Docker
CLI plugin installed there. Listing host plugin directories in a per-agent `cliPluginsExtraDirs`
would also expose every plugin in those directories.

## Decision

Every launch with Docker access gets its own Docker client configuration directory,
`<PASEO_HOME>/nono-paseo/docker/agents/<agent path key>/docker-config/`, recreated at each launch,
granted read-write, removed on archive, and always named by `DOCKER_CONFIG`. `BUILDX_CONFIG` stays
on the separate buildx directory and is set only with a buildx builder definition.

At launch the plugin asks the host's Docker CLI (with the Paseo daemon's environment) where its
Docker CLI plugins are, and for exactly `compose` and `buildx` creates
`cli-plugins/docker-<name>` symlinks to their real paths. Each real path receives a read-only
single-file grant. No other host plugin and nothing under the host's `~/.docker` is exposed.
Host-side code never runs the Docker CLI with a per-agent `DOCKER_CONFIG`.

## Consequences

- Compose and BuildKit builds work inside the sandbox wherever the host CLI finds the two Docker
  CLI plugins, independent of the host's plugin layout.
- The agent can replace or delete its own links, which only changes what its own sandboxed CLI
  runs and is undone at the next launch; it cannot write the host plugin binaries.
- The host's client configuration and registry credentials remain unavailable inside the sandbox,
  as ADR 0004 already states; the consequence there that `DOCKER_CONFIG` is the buildx directory
  is superseded by this ADR.
- A failed discovery skips the affected links and logs a warning; it never refuses a launch.
- Whether a read-only single-file grant lets the binary execute is verified by the Linux
  integration suite and a manual macOS Docker Desktop check.
