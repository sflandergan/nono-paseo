# ADR 0008 — Serve Docker workspace mounts through volume subpaths

Status: Accepted 2026-12-22.

Amends [ADR 0003](0003-docker-access-through-filtering-proxy.md), which refused every host bind
mount.

## Context

Issue #24: Compose projects and Testcontainers suites that mount project files fail inside a
sandboxed agent. The Docker daemon runs outside the sandbox and resolves a bind source itself, each
time a container starts. The agent can write its workspace, so it can place a symlink there to a
path nono denies it, and the daemon would follow it. A path check in the Docker daemon proxy cannot
prevent this, because the path can change after the check.

Docker resolves a volume subpath beneath the volume and refuses one that leads outside it. On Docker
Desktop, a plain bind through such a symlink exposed the target, and a volume subpath refused it.

## Decision

Agents may bind-mount their workspace directory and paths inside it, and no other host path. The
proxy rewrites each Docker workspace mount to a mount of the agent's Docker workspace volume, a
`local` volume bound to the workspace directory, with the source as its subpath.

The plugin records the workspace directory's real path and directory identity at launch, outside the
sandbox. The proxy compares them before every request that makes the daemon open the volume, and
refuses the request when they differ.

A Docker workspace mount never gives a container more access than nono gives the agent. Docker
workspace mounts are unavailable when nono does not grant the workspace directory read-write, when a
path nono denies lies inside it, or when either cannot be determined.

Rejected alternatives:

- **Check the path and forward a plain bind.** Symlinks inside the workspace could be swapped after
  the check.
- **Copy the files into a volume.** Container writes would not reach the workspace.
- **Hold the volume open with a plugin container while checking it.** This also closes the timed
  swap described below, but adds a container start to each mount for an attack that needs a hostile
  agent and precise timing.
- **Allow every path nono grants.** Each further root needs its own protection; the workspace covers
  the known uses.

## Consequences

- **Accepted risk, timed swap:** on macOS the sandbox lets an agent move its workspace directory and
  put a symlink in its place. A swap timed between the proxy's check and the daemon opening the
  volume exposes the symlink's target to the container, with the daemon's access.
- **Accepted risk, Docker restarting containers itself:** restart policies are kept, and a container
  the daemon restarts by itself passes no proxy check. A swap left in place at that moment has the
  same effect.
- On Linux, a container running as root can create root-owned and setuid files in the workspace, as
  with any Docker bind mount. Device files are prevented by dropping the `MKNOD` capability.
- Docker workspace mounts need Docker API 1.45 (Docker 26) for volume subpaths. Older daemons keep
  refusing host bind mounts.
- Bind mounts of `/tmp` and of the Docker socket stay refused, so this repository's own integration
  suite, which mounts the Docker socket, still cannot run inside an agent.
