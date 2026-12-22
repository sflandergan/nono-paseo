# Docker Workspace Mounts Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** A sandboxed agent can bind-mount its workspace directory, and paths inside it, with ordinary Docker, Compose, and Testcontainers requests.

**Architecture:** The Docker daemon proxy rewrites each host bind mount inside the workspace directory into a mount of a per-agent `local` volume bound to that directory, with the source as the volume subpath. The Docker request policy stays pure and judges resolved paths; the proxy resolves sources, checks the workspace directory identity, creates the volume, and restores the bind view in replies. Availability is determined at each launch from `nono why` and the resolved profile manifest.

**Tech Stack:** TypeScript on Node 26 (`node --test`), Docker Engine API 1.45+, nono 0.83+.

Spec: [spec.md](spec.md). Decision: [ADR 0008](../../docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md).

## Global Constraints

- Host bind mounts outside the workspace directory stay refused, including `/tmp`, other paths nono grants, and the Docker socket.
- Docker workspace mounts need Docker API 1.45 (Docker 26). Older daemons refuse host bind mounts with an error naming Docker 26.
- None of the availability conditions ever refuses a launch.
- Refusals use the existing `nono-paseo:` error form and state the source and the reason.
- The name of the Docker workspace volume appears in no reply.
- The Docker workspace volume has driver `local`, options `type=none`, `o=bind`, `device=<workspace directory>`, the owner label, and a name with the reserved `nono-paseo-` prefix.
- A container created with a Docker workspace mount or any `VolumesFrom` entry has `MKNOD` added to its `CapDrop`.
- `Binds` options `ro`, `rw`, `rprivate`, `cached`, `delegated`, `consistent` are accepted; `z`, `Z` only when the daemon reports no SELinux; every other option is refused.
- `BindOptions`: only `CreateMountpoint` and a `Propagation` of `""` or `rprivate`.
- No setting and no migration. Files without the new records stay valid.
- No `Co-Authored-By` lines in commits.

## Decisions made while planning

- **Existing containers:** when a later launch finds mounts unavailable, containers created earlier keep them; only the workspace directory identity check applies (ADR 0008).
- **Missing sources:** the proxy creates them with a plain recursive `mkdir`. The race is an accepted risk in ADR 0008; add no extra check. The README suggests putting `ln` under ask or deny, and says that this does not prevent the race.
- **Term:** "Workspace directory identity" (glossary).

## Stated assumptions

- For an agent without a workspace, "workspace directory" is the launch scope, which is the requested directory.
- A denied pattern is judged by the directory that holds its first wildcard (`*`, `?`, `[`, `{`). This blocks at least as much as the spec's "part before its first wildcard".
- Inspect and list show the resolved host path, which differs from the requested source when that used a symlink or `..`.
- `VolumesFrom` creates do not check the identity; the spec's list is create with a host bind mount, start, restart, and archive read or upload.

## Verified facts the code relies on

Measured on 2026-12-22 (Docker 29.10.2, nono 0.83.0 and 0.84.0). They settle the spec's two open assumptions; the CI integration run on Ubuntu is the final confirmation.

| Fact | Observed |
|---|---|
| `HostConfig.Mounts` in container inspect | Keeps `VolumeOptions.Subpath`, also at API 1.44 |
| `Mounts` in inspect and list rows | `{Type, Name, Source, Destination, Driver, Mode, RW, Propagation}`, no subpath |
| List rows | `HostConfig` holds only `NetworkMode` |
| Mount inherited through `VolumesFrom` | Keeps the subpath and read-only flag; absent from `HostConfig.Mounts` |
| Subpath leaving the volume, or missing | Create answers 201; start answers 400 `path concatenation escapes the base directory, base: /var/lib/docker/volumes/<name>/_data, subpath: <subpath>` |
| Create with `Subpath` at API 1.44 | 400 `VolumeOptions.Subpath needs API v1.45 or newer` |
| Volume events | Carry no labels, so the agent's label filter already drops them |
| Removing the volume after the directory is gone | Succeeds |
| Native ext4 (Docker Desktop VM) | Subpath, file subpath, read-only, escape refusal at start, and `MKNOD` drop behave as on a shared folder |
| `nono why --json` | `{"status":"allowed"}` or `{"status":"denied", ...}`, exit 0 both ways; warnings go to stderr |
| `nono profile show <profile> --format manifest` | `filesystem.deny[].path`, patterns written literally, `$WORKDIR` expanded from the working directory |

## Domain model

| Glossary term | Implemented by |
|---|---|
| Host bind mount | `request-policy/route-policies/container-create/host-bind-mounts.ts` (`HostBindMount`), `docker-workspace-mounts/host-bind-source.ts` (`HostBindSource`) |
| Docker workspace mount | `request-policy/route-policies/container-create/docker-workspace-mounts.ts`, `docker-workspace-mounts/docker-workspace-mount-availability.ts` (`DockerWorkspaceMountAvailability`), `request-policy/docker-workspace-mount-reply.ts` |
| Docker workspace volume | `docker-workspace-mounts/docker-workspace-volume.ts` (`DockerWorkspaceVolume`), `docker-workspace-volume-provisioning.ts`, `request-policy/docker-workspace-volume-redaction.ts` |
| Workspace directory identity | `docker-workspace-mounts/workspace-directory-identity.ts` (`WorkspaceDirectoryIdentity`) |
| Agent Docker object | `agent-docker-objects.ts` holds the identity and the Docker workspace volume record, outside the agent's volumes |

Value objects introduced: `WorkspaceDirectoryIdentity`, `HostBindSource`, `ResolvedPath` (`resolved-path.ts`, infrastructure: an absolute path with symlinks followed). Reused: `DirectoryPath`, `VolumeName`, `ContainerId`, `AgentId`, `DockerApiVersion`.

All paths above are under `src/runtime-security/docker-access/`. Also introduced: `AbsolutePath` (`src/runtime-security/absolute-path.ts`, which `DirectoryPath` and `ResolvedPath` narrow) and `ContainerPath` (in `host-bind-mounts.ts`).

## Docs used

`docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/runtime-security/CONTEXT.md`, `docs/adr/index.md`, ADR 0008, `docs/features/index.md`, `docs/features/docker-access.md`, `docs/LOGGING.md` (empty), `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`, `docs/CI.md`.

## Verification baseline

Run `pnpm install --frozen-lockfile` once. At planning time `pnpm test` passed 770 tests.

The task code was checked against the current sources by reading, not by compiling or running it. Treat a mismatch the type checker finds as a mistake in the task, and fix it in the smallest way.

After every task: `pnpm run typecheck && pnpm test && pnpm run format:check` (run `pnpm run format` first). Before handoff, also `pnpm build && pnpm test:integration`, and the changed-code audit from `docs/CODING_GUIDELINES.md`.

## Tasks

Execute in order.

| # | Objective | Primary files | Verification | File |
|---|---|---|---|---|
| 1 Workspace directory identity | Value objects and persisted state for the identity and the Docker workspace volume | `agent-docker-objects.ts`, `agent-docker-objects-file.ts`, `docker-workspace-mounts/` | typecheck, unit tests | [tasks/01-workspace-directory-identity.md](tasks/01-workspace-directory-identity.md) |
| 2 Launch availability | Decide from nono whether mounts are available | `nono-directory-access.ts`, `symlink-resolution.ts`, `launch-workspace-mount-availability.ts` | typecheck, unit tests | [tasks/02-launch-availability.md](tasks/02-launch-availability.md) |
| 3 Launch wiring | Resolve the scope once and record availability at each launch | `index.server.ts`, `launch-scope.ts`, `docker-access.ts` | typecheck, unit tests | [tasks/03-launch-wiring.md](tasks/03-launch-wiring.md) |
| 4 Request policy | Parse, judge, and rewrite host bind mounts | `request-policy/` | typecheck, unit tests | [tasks/04-host-bind-mount-policy.md](tasks/04-host-bind-mount-policy.md) |
| 5 Proxy | Resolve sources, check identity, create directories and the volume | `docker-daemon-proxy/`, `docker-workspace-mounts/` | typecheck, unit tests | [tasks/05-proxy-workspace-mounts.md](tasks/05-proxy-workspace-mounts.md) |
| 6 Replies | Show binds again and hide the volume name | `request-policy/`, `docker-daemon-proxy/` | typecheck, unit tests | [tasks/06-reply-rewriting.md](tasks/06-reply-rewriting.md) |
| 7 Archive | Remove the Docker workspace volume last | `agent-docker-objects-removal.ts` | typecheck, unit tests | [tasks/07-archive-removal.md](tasks/07-archive-removal.md) |
| 8 Integration | Prove the behaviour with real Docker, nono, and OpenCode | `test/integration/` | `pnpm build && pnpm test:integration` | [tasks/08-integration-scenarios.md](tasks/08-integration-scenarios.md) |
| 9 Documentation | Describe mounts, limits, and risks | `README.md`, `docs/` | format check, manual macOS check | [tasks/09-documentation.md](tasks/09-documentation.md) |
