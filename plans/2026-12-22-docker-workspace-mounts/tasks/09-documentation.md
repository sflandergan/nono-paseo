# Task 9: Document Docker workspace mounts and verify on macOS

**Objective:** Replace "no host bind mounts" in the user and architecture documents, record the limits and accepted risks, and run the manual macOS check.

**Dependencies:** Tasks 1–8. The glossary is already committed.

**Files:**
- Modify: `README.md`, `docs/ARCHITECTURE.md`, `docs/features/docker-access.md`, `docs/features/index.md`, `docs/TESTING.md`, `docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md`

- [ ] **Step 1: README**

In `## Docker access`, replace the start of the "Refused with a `nono-paseo:` error" bullet, "host bind mounts of any kind, including the workspace (files reach containers through the build context or `docker cp`)", with "host bind mounts outside the workspace directory, including `/tmp` and the Docker socket", and delete its last sentence ("A test suite that itself bind-mounts a host directory into a container is therefore refused."), replacing it with "A test suite that mounts the Docker socket or `/tmp` is therefore refused."

Add this subsection after the two bullets:

```markdown
### Docker workspace mounts

The agent can bind-mount its workspace directory, and files and directories inside it, with
`docker run -v`, `--mount type=bind`, Compose (including file-backed `secrets:`), and
Testcontainers. Clients need no changes. The proxy forwards each one as a mount of a per-agent
Docker volume bound to the workspace directory, so Docker refuses a symlink that leaves it.

- They need Docker 26 or newer.
- They are refused when nono does not grant the workspace directory read-write, when a path the
  profile denies lies inside it, or when either cannot be determined. The agent still opens; the
  reason is logged and given with each refusal.
- A source outside the workspace directory is refused. A missing source is created for `-v` and for
  `CreateMountpoint`. SELinux relabelling (`z`, `Z`) is refused on SELinux daemons.
- Moving or replacing the workspace directory makes Docker requests that would open it fail until
  the original directory is restored.
- Containers get no `MKNOD` capability. On Linux, a container running as root can still create
  root-owned and setuid files in the workspace.

Accepted risks (see [ADR 0008](docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md)):
a hostile agent that swaps its workspace directory with precise timing can expose another
directory; a swap left in place is not noticed when Docker restarts a container by itself; a swap
timed against the creation of a missing source can leave empty directories outside the workspace;
and containers created earlier keep their mounts when the agent is opened again and may no longer
use them.

To make the two swap-based risks harder, you can require approval for `ln`, or deny it, in your
OpenCode configuration:

    { "permissions": [{ "action": "shell", "resource": "ln *", "effect": "ask" }] }

This is a hurdle, not protection: an agent can also create symlinks with `node`, `python`, `git`, or
by unpacking an archive.
```

Under `### Removing the plugin`, add: "Containers that use a Docker workspace volume keep working after a rollback; remove that volume by hand (`docker volume ls --filter label=nono-paseo.agent`)."

- [ ] **Step 2: Architecture**

In `docs/ARCHITECTURE.md`, in the **nono-paseo** ownership bullet add "determining and serving each agent's Docker workspace mounts;" after "its Docker request policy;". After the paragraph starting "The Docker daemon proxy is trusted host code" add:

```markdown
The Docker daemon opens mount sources itself, so nono does not limit what a host bind mount
exposes. The only host bind mounts allowed are Docker workspace mounts, served as subpaths of a
per-agent volume bound to the workspace directory, so the daemon refuses a symlink that leaves it.
Each time Paseo opens an agent, nono's answers about that directory decide whether the agent may
use them, and the workspace directory identity is checked before requests that open the volume.
Accepted risks: a precisely timed swap of the workspace directory, a swap left in place when Docker restarts a
container itself, empty directories created outside the workspace by a swap timed against the
creation of a missing source, and mounts kept by containers created before the agent lost the
permission (see [ADR 0008](adr/0008-docker-workspace-mounts-through-volume-subpaths.md)).
```

- [ ] **Step 3: Feature map and index**

In `docs/features/docker-access.md`:

- Replace the bullet "No host bind mounts or privileged containers (nor added capabilities, devices, or host namespaces)." with "Docker workspace mounts are the only host bind mounts; no privileged containers, added capabilities, devices, or host namespaces. Whether an agent may use them is checked each time Paseo opens it and never prevents it from opening; Docker 26 or newer is needed."
- In the Compose bullet, replace the sentence "Host bind mounts (including file-backed `secrets:` and `configs:`), privileged containers, and the other refusals above still apply." with "Bind mounts inside the workspace directory work, including file-backed `secrets:` and `configs:`; mounts outside it, privileged containers, and the other refusals above still apply."
- Under "Main Packages and Entry Points" add:

```markdown
- `src/runtime-security/docker-access/docker-workspace-mounts/` — the workspace directory
  identity, the mount permission, host bind source resolution, and the Docker workspace volume.
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-requests.ts` and
  `docker-workspace-mount-replies.ts` — the proxy's steps before forwarding and on replies.
```

- Under "Non-obvious Decisions" add:

```markdown
- [ADR 0008](../adr/0008-docker-workspace-mounts-through-volume-subpaths.md) — host bind mounts
  are limited to the workspace directory and served through volume subpaths, so a symlink inside it
  cannot lead the daemon outside.
```

In `docs/features/index.md`, replace "with no host bind mounts or privileged containers" with "with host bind mounts only inside the workspace directory and no privileged containers".

In ADR 0008, change only wording: "at launch" to "when Paseo opens the agent" (Decision), and "when a later launch finds Docker workspace mounts unavailable" to "when the agent is opened again and may no longer use Docker workspace mounts" (Consequences). Keep "Started at launch" in the rejected alternatives as "Started when the agent opens".

- [ ] **Step 4: Testing**

In `docs/TESTING.md`, after the paragraph describing the integration image add:

```markdown
The Docker workspace mount scenario bind-mounts a host temporary directory into the suite's
container at the same path, because the host's Docker daemon opens mount sources. A container
empties it before the suite removes it.
```

- [ ] **Step 5: Manual check on macOS with Docker Desktop**

Build, install, and reload the plugin (`pnpm build && paseo plugin install "$PWD/dist" && paseo plugin reload nono-paseo`), open an OpenCode agent in a disposable workspace, and have it run:

| Command | Expected |
|---|---|
| `docker run --rm -v "$PWD":/w alpine:3.20 sh -c 'echo ok > /w/out'` | `out` appears in the workspace |
| `docker run --rm -v "$PWD":/w:ro alpine:3.20 touch /w/x` | Read-only file system |
| `docker run --rm -v "$PWD/out":/f alpine:3.20 cat /f` | prints `ok` |
| A Compose project with `./data:/data`, then `docker compose up -d` | starts, and the files are visible |

Then create a container with `docker create --name moved -v "$PWD":/w alpine:3.20 true`, move the workspace directory away yourself, and put a symlink to another directory in its place. `docker start moved` and a new `docker run -v` must both fail with "was moved or replaced". Restore the directory afterwards.

Only a person can run this against their Paseo installation. If it was not run, say so in the handoff.

- [ ] **Step 6: Final verification and commit**

Run: `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build && pnpm test:integration`
Expected: all pass. Run the changed-code audit from `docs/CODING_GUIDELINES.md` over the whole diff.

```bash
git add README.md docs
git commit -m "Document Docker workspace mounts (#24)"
```
