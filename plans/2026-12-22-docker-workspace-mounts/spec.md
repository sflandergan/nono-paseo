# Docker workspace mounts

Issue: [#24](https://github.com/sflandergan/nono-paseo/issues/24).
Decision: [ADR 0008](../../docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md).

## Goal

A sandboxed agent can bind-mount its workspace directory, and files and directories inside it, with
ordinary Docker, Compose, and Testcontainers requests. Clients need no changes. A container never
gets more access to host files than nono gives the agent, apart from the risks ADR 0008 accepts.

## Non-goals

- Host bind mounts outside the workspace directory, including `/tmp`, other paths nono grants, and
  the Docker socket.
- Preventing the timed workspace swap, or a swap in place while Docker restarts a container itself.
- Workspace mounts on Docker older than 26.
- Changing how the workspace directory is resolved for nono's own grants.

## Behaviour

### Accepted requests

| Request | Result |
|---|---|
| `HostConfig.Binds` entry with an absolute source in the workspace | Docker workspace mount |
| `HostConfig.Mounts` entry of type `bind` with such a source | Docker workspace mount |
| Read-only in either form | Mounted read-only |
| Missing source in `Binds`, or in `Mounts` with `BindOptions.CreateMountpoint: true` | Directory created, then mounted |
| Missing source in `Mounts` otherwise | Refused; the error names the missing path |
| Source outside the workspace, directly or through a symlink | Refused; the error names the source |

- `Binds` options: `ro`, `rw`, `rprivate`, `cached`, `delegated`, and `consistent` are accepted.
- `z` and `Z` (SELinux relabelling) are accepted and dropped when the daemon does not report SELinux
  in the `SecurityOptions` of `GET /info`, because they have no effect there. When it does, or when
  that cannot be determined, they are refused with an error saying that relabelling is not
  supported: a volume mount with a subpath cannot carry the option.
- Any other option, including shared or slave propagation, is refused.
- `BindOptions`: only `CreateMountpoint` and a `Propagation` of `""` or `rprivate` are accepted.
- A source may contain `.` and `..` segments. Only the path it resolves to is judged.
- Existing rules for named volumes, anonymous volumes, and tmpfs mounts do not change.

### Permission

Each time Paseo opens an agent, the agent may use Docker workspace mounts if all of these hold:

1. nono reports the workspace directory as granted for `readwrite`, asked with the profile
   and grants the agent runs with (`nono why --json`).
2. No denied path in the resolved profile (`nono profile show --format manifest`) lies inside the
   workspace directory. Each denied path is compared both as written and with symlinks resolved. A
   pattern is judged by the directory that holds its first wildcard: mounts are refused when that
   directory is inside the workspace or is one of its parent directories. A denied path that cannot
   be resolved also refuses mounts, unless it lies below a file, where nothing can exist.
3. Both answers were obtained and understood.

Otherwise the agent still opens with Docker access, the reason is logged, and each host bind mount is
refused with that reason. A daemon older than API 1.45 is also refused, with an error naming
Docker 26. None of these conditions ever prevents an agent from opening.

## Security

The Docker daemon runs outside the sandbox and opens mount sources itself, so nono does not limit
what a mount exposes. The threat is an agent that uses a mount to reach files nono denies it,
whether through a prompt injection or a careless project file.
[ADR 0008](../../docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md) holds the
experiments, the rejected alternatives, and the reasoning.

| Threat | Protection |
|---|---|
| Source outside the workspace, also through `..` or a symlink | The proxy judges the resolved path |
| Symlink inside the workspace swapped after the proxy's check | Docker refuses a subpath that leaves the volume, at every start |
| Workspace directory replaced and left that way | Workspace directory identity check before each request that opens the volume |
| Path nono denies inside the workspace, also through a symlink | That agent may not use Docker workspace mounts |
| Workspace directory not granted read-write by nono | That agent may not use Docker workspace mounts |
| Device file created in the workspace (Linux) | `MKNOD` is dropped |
| Agent using the Docker workspace volume directly | Its name is reserved, and it is not one of the agent's volumes |

Accepted risks:

- **Timed swap:** the workspace directory is replaced exactly between the proxy's check and Docker
  opening the volume. This needs a hostile agent and precise timing.
- **Docker restarting a container itself:** no request passes the proxy, so a swap left in place at
  that moment is not noticed.
- **Creating a missing source:** a parent directory replaced by a symlink between the proxy's check
  and its `mkdir` leaves empty directories outside the workspace.
- **Containers created earlier:** when the agent is opened again and may no longer use Docker workspace
  mounts, they keep their mounts and only the workspace directory identity check applies.

Reopening an agent after its workspace directory was replaced is a problem of nono's own grants and
is tracked in [#46](https://github.com/sflandergan/nono-paseo/issues/46).

## Architecture

The existing split stays: the Docker request policy is pure, and the proxy performs all I/O.

- **Workspace directory when the agent opens.** The entrypoint resolves the profile scope once and
  passes the same value to Docker access and profile application.
- **Workspace directory identity.** The real path, device number, and inode number of the workspace
  directory are recorded each time Paseo opens the agent, in the file that keeps the agent's Docker
  objects. Files without the record stay valid and mean that Docker workspace mounts are refused until the agent is opened again.
- **Docker workspace volume.** One per agent, created before the first Docker workspace mount is
  forwarded:
  - driver `local`, options `type=none`, `o=bind`, `device=<workspace directory>`, with the owner
    label;
  - a name with the reserved `nono-paseo-` prefix, so no client can create it;
  - recorded separately from the agent's volumes and before creation, so the agent cannot mount,
    inspect, list, or remove it by name, and clean-up always finds it;
  - an existing volume of that name is used only when its driver options match; otherwise the mount
    is refused.
- **Mount field policies.** `Binds` and `Mounts` parse into one representation of a host bind mount
  and share one set of rules. Like Docker object references, sources are collected first, resolved by
  the proxy, and then judged by the policy.

## Data flow

### Container create

1. The policy reads the body strictly, as today, and collects the host bind sources.
2. The proxy checks the workspace directory identity, then normalises each source (`.` and `..`) and
   resolves it with symlinks followed. For a missing source it resolves the nearest existing parent.
3. The policy judges each resolved path against the workspace directory.
4. The proxy creates missing directories where the table above allows it, and makes sure the Docker
   workspace volume exists.
5. Every host bind mount is forwarded as a `HostConfig.Mounts` entry of type `volume` with the
   Docker workspace volume, `NoCopy: true`, the requested target and read-only flag, and the
   resolved source relative to the workspace as `Subpath`. `Subpath` is omitted for the workspace
   directory itself.
6. The request is forwarded at the client's API version, or 1.45 when that is older.

`NoCopy` keeps bind behaviour: Docker otherwise copies image files into an empty volume directory.
Resolving in step 2 gives clear errors; Docker's own subpath lookup is what enforces the boundary.

A container created with a Docker workspace mount or any `VolumesFrom` entry has `MKNOD` added to its
`CapDrop`. `VolumesFrom` is included because it can inherit a Docker workspace mount.

### Requests that open the volume

Once the agent has a Docker workspace volume, the proxy checks the workspace directory identity
before forwarding a container start, a restart, and an archive read or upload (`docker cp`, which mounts a
stopped container's volumes). The check passes when the recorded path is a directory and not a
symlink, resolves to itself, and has the recorded device and inode numbers.

### Replies

Container inspect and the agent's own rows in the container list show each Docker workspace mount as
the bind it was requested as, with its host path, in both `Mounts` and `HostConfig.Mounts`. A mount
inherited through `VolumesFrom` whose subpath the reply does not contain shows the workspace
directory. The name of the Docker workspace volume appears in no reply.

### Archive

The agent's containers are removed first, then its networks and volumes, then the Docker workspace
volume. Removing it never deletes workspace files, and works when the workspace directory no longer
exists. A failed removal keeps the agent's file, so the next plugin start retries, as for other
Agent Docker objects.

## Error handling

- Refusals use the existing `nono-paseo:` error form and state the source and the reason.
- A failed identity check says that the workspace directory was moved or replaced since the agent was
  opened, and asks to restore the original directory. It does not suggest reopening the agent,
  because opening follows a symlink left at that path.
- An agent opened with another workspace directory than its Docker workspace volume is bound to is
  refused with both paths. The volume is not recreated.
- Docker's own subpath errors are relayed, with the Docker workspace volume's name and its path on
  the daemon replaced by the workspace directory.
- A failure to create the Docker workspace volume or a missing source directory fails that create
  request only.

## Testing

**Unit**

- Both mount forms: accepted and refused sources, options, read-only, and mixed volume, tmpfs, and
  bind lists.
- `z` and `Z` with a daemon that reports SELinux, one that does not, and a failed lookup.
- Sources that are symlinks inside the workspace, lead outside it, use `..` to stay inside or to
  leave it, or name a sibling that shares the workspace's name as a prefix.
- The rewritten body: subpath, `NoCopy`, dropped `MKNOD` (also with `VolumesFrom`), and API version.
- Permission: nono denial, read-only answer, denied path inside, symlinked denied path, unresolvable
  denied path, patterns, failed or unreadable nono output, and an old daemon.
- Workspace directory identity: unchanged, replaced by a symlink, replaced by another directory, and missing;
  for create, start, restart, and archive routes.
- Reply rewriting, a file without the new records, and removal order on archive.

**Integration (Linux)**

- `docker run -v` reads and writes a workspace file; `:ro` refuses a write.
- A source symlink created by the agent to a path outside its grants is refused.
- A symlink swapped in between create and start is refused by Docker.
- A Compose project mounts a project directory and uses file-backed `secrets:`. The existing scenario
  that expects this refusal changes to a source outside the workspace.
- A create at an API version older than 1.45, as some Testcontainers versions send, succeeds.
- `mknod` fails in a container with a Docker workspace mount.
- Archiving removes the Docker workspace volume and leaves workspace files in place.

The suite's Paseo daemon runs in a container but uses the host's Docker daemon. These scenarios
therefore need a workspace directory that exists at the same path on the Docker host and in that
container, and that the fixture user can write.

**Manual (macOS, Docker Desktop)**

- Read-write, read-only, single-file, and Compose mounts from a sandboxed agent.
- Moving the workspace directory away and putting a symlink in its place makes the next create and
  start fail.

## Rollout

- No setting and no migration. Existing agents gain Docker workspace mounts when they are next opened.
- README: describe Docker workspace mounts and their limits, and state that they need Docker 26 or
  newer. `docs/ARCHITECTURE.md` and the Docker access feature map: replace "no host bind mounts" and
  add the accepted risks.
- After a rollback, containers that already use a Docker workspace volume keep working, and that
  volume must be removed by hand; it carries the `nono-paseo.agent` label.

## UI Design

```text
ui-design: not-required
```

## Open questions

None. The plan's "Verified facts" record the measurements for the two assumptions this design rests
on: volume subpaths of a `local` bind volume behave on ext4 as on a Docker Desktop shared folder,
and container inspect replies keep the subpath needed to show the original bind.
