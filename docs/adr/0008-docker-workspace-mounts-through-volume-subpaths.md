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

Creating a symlink needs no access to its target. nono checks access when the agent follows a link,
but its rules do not apply to the Docker daemon.

Experiments on macOS with Docker Desktop (Docker 29.10.2) and nono 0.84.0 showed:

| Attempt | Result |
|---|---|
| Plain bind through a workspace symlink to an outside directory | The outside file was readable |
| The same symlink as a volume subpath | Docker refused it: the path escapes the base directory |
| A sandboxed process moves its workspace directory and puts a symlink in its place | Succeeded; a volume bound to that path then exposed the target |
| The same swap while a container already held the volume open | New mounts failed and nothing was exposed |

The first two are easy for an agent to cause and need little or no timing. Replacing the workspace
directory itself needs a deliberately hostile agent, for example after a prompt injection. On Linux
the sandbox is expected to block it, because the parent directory is not granted; this is untested.

## Decision

Agents may bind-mount their workspace directory and paths inside it, and no other host path. The
proxy rewrites each Docker workspace mount to a mount of the agent's Docker workspace volume, a
`local` volume bound to the workspace directory, with the source as its subpath.

The plugin records the workspace directory's real path and directory identity when Paseo opens the
agent, outside the sandbox. The proxy compares them before every request that makes the daemon open
the volume, and refuses the request when they differ.

A Docker workspace mount never gives a container more access than nono gives the agent when the
mount is created. Docker workspace mounts are unavailable when nono does not grant the workspace directory read-write, when a
path nono denies lies inside it, or when either cannot be determined.

Rejected alternatives:

- **Check the path and forward a plain bind.** Symlinks inside the workspace could be swapped after
  the check.
- **Copy the files into a volume.** Container writes would not reach the workspace.
- **Hold the volume open with a plugin container.** Docker does not open the path again while a
  container uses the volume. Started when the agent opens, such a container costs one idle
  container per agent, delays the launch, and is lost when Docker restarts. Started briefly for each
  mount, it must be combined with a check that Docker opened the right directory. Either form
  addresses the timed swap described below, but its cost and complexity are out of proportion to an
  attack that needs a hostile agent and precise timing.
- **Prove the opened directory with a temporary file.** An agent that can read the swapped-in
  directory can copy the file and defeat the check.
- **Compare directory identity inside a container.** Docker Desktop shows containers different inode
  numbers from the host's.
- **Compare the parent directory's change time before and after the mount.** It revealed a swap that
  was undone again, but without a holding container it is noticed only after the agent's container
  has started.
- **Forbid moving the workspace directory through nono.** The one Seatbelt rule tried did not prevent
  it.
- **Allow every path nono grants.** Each further root needs its own protection; the workspace covers
  the known uses.

## Consequences

- **Accepted risk, timed swap:** on macOS the sandbox lets an agent move its workspace directory and
  put a symlink in its place. A swap timed between the proxy's check and the daemon opening the
  volume exposes the symlink's target to the container, with the daemon's access. A swap that is
  still in place when the proxy checks is refused.
- **Accepted risk, Docker restarting containers itself:** restart policies are kept, and a container
  the daemon restarts by itself passes no proxy check. A swap left in place at that moment has the
  same effect.
- **Accepted risk, missing source directories:** the proxy creates a missing source outside the
  sandbox. An agent that replaces a parent directory with a symlink between the check and the
  creation gets empty directories created outside the workspace, with the Paseo daemon user's
  rights. Nothing that exists can be read, changed, or removed this way, and Docker still refuses to
  mount the location. Denying `ln` to the agent would not prevent it, because many tools create
  symlinks.
- **Accepted risk, existing containers:** when the agent is opened again and may no longer use
  Docker workspace mounts, for example because the profile now denies a path inside the workspace,
  containers created earlier keep their mounts, also when inherited through `VolumesFrom`, and can
  still be started. Only the workspace directory identity check applies to them; new host bind
  mounts are refused.
- On Linux, a container running as root can create root-owned and setuid files in the workspace, as
  with any Docker bind mount. Device files are prevented by dropping the `MKNOD` capability.
- Docker workspace mounts need Docker API 1.45 (Docker 26) for volume subpaths. Older daemons keep
  refusing host bind mounts.
- Bind mounts of `/tmp` and of the Docker socket stay refused, so this repository's own integration
  suite, which mounts the Docker socket, still cannot run inside an agent.
