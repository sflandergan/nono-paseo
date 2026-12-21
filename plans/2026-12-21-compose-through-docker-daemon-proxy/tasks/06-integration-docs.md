# Task 06 — Documentation for the Compose boundary

## Objective

Document the supported Compose lifecycle, the Docker client configuration directory, and the
plugin-link model in the Docker access feature map, the architecture ownership list, and the
testing docs.

## Files

- Modify: `docs/features/docker-access.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/TESTING.md`

## Dependencies

Consumes Tasks 01–05 as committed. A prior BLOCKED attempt left uncommitted draft edits in
these three files. Review them with `git diff -- docs/`; keep only what matches this task
exactly. Stage **only these three files** and verify with `git diff --cached --stat` before
committing.

## Execution fences (binding)

- Edit only the files listed above. If any other doc contradicts the new behavior, STOP and
  report BLOCKED naming it instead of editing it.
- This task runs **no integration suite, no servers, and no manual acceptance**. Manual macOS
  acceptance is controller-owned (see `plan.md` § Controller-owned manual macOS acceptance)
  and is never a worker step: do not fabricate a `HOME`, copy `~/.docker`, or start a Paseo
  daemon, model server, or `opencode serve`.
- Throwaway files only under `${TMPDIR:-/tmp}/nono-paseo/task06-docs/` (create with
  `mkdir -p -m 700`), removed before your report.
- If a prescribed replacement does not match the current doc text, STOP and report the exact
  mismatch instead of adapting it.

- [ ] **Step 1: `docs/ARCHITECTURE.md`**

In the ownership list, replace "creating, starting, idling, and removing each agent's Docker
builder and writing its buildx builder definition." with "creating, starting, idling, and
removing each agent's Docker builder, writing its buildx builder definition, and preparing
its Docker client configuration directory."

- [ ] **Step 2: `docs/TESTING.md`**

Replace the first sentence of the paragraph beginning "The integration image carries the
Docker CLI with its buildx and compose plugins, and the daemon runs with" so it reads:

```text
The integration image carries the Docker CLI with its buildx and compose plugins only in
`/usr/local/libexec/docker/cli-plugins`, which the sandbox cannot read, so sandboxed
`docker compose` and `docker buildx` work only through the links in each agent's Docker client
configuration directory, and the daemon runs with
```

Keep the rest of that paragraph unchanged.

- [ ] **Step 3: `docs/features/docker-access.md`**

Replace the buildx bullet with:

```markdown
- Image builds use BuildKit through the agent's own Docker builder: a rootless `moby/buildkit`
  container the plugin creates on the agent's behalf, which is one of the agent's Docker objects.
  buildx reaches it with a per-agent buildx configuration (`BUILDX_CONFIG`, `BUILDX_BUILDER=
  nono-paseo`) and an exec into that container. The daemon's own BuildKit (`/grpc`, `/session`)
  stays refused. The Docker builder is created and started when buildx inspects it or when the
  agent lists containers, stopped after 15 minutes without an exec connection, and removed on
  archive.
- Every launch gets a Docker client configuration directory (`docker-config/` beside `buildx/`),
  recreated read-write at each opening, removed on archive, and named by `DOCKER_CONFIG`
  independently of the buildx builder definition (without it the launch keeps
  `DOCKER_BUILDKIT=0` and no buildx variables). At launch the plugin asks the host's Docker CLI which Docker CLI plugins it has and
  links exactly `compose` and `buildx` into `cli-plugins/` at their real paths, each with a
  read-only single-file grant; no other plugin and nothing under the host's `~/.docker` is
  exposed, and host-side Docker CLI runs never use a per-agent `DOCKER_CONFIG`. A failed listing
  skips the affected links with a warning and never refuses the launch. Inspecting or removing a
  volume that does not exist answers 404 `no such volume`, so Compose can create named volumes.
- Supported Compose lifecycle for projects built only from the agent's Docker objects:
  `up -d --wait`, `ps`, `port`, `logs`, `build`, and `down --volumes --remove-orphans`. Host bind
  mounts (including file-backed `secrets:` and `configs:`), privileged containers, and the other
  refusals above still apply.
```

In "Main Packages and Entry Points", after the `docker-builder/` bullet, add:

```markdown
- `src/runtime-security/docker-access/docker-client-configuration.ts` — prepares each agent's
  Docker client configuration directory and its compose/buildx Docker CLI plugin links.
- `src/runtime-security/docker-access/docker-cli-plugins.ts` — lists the host CLI's Docker CLI
  plugins through `docker info` and selects compose and buildx.
```

In "Non-obvious Decisions", after the ADR 0004 bullet, add:

```markdown
- [ADR 0007](../adr/0007-docker-cli-plugins-through-per-agent-client-configuration.md) — expose
  the host's compose and buildx Docker CLI plugins through per-agent Docker client configuration
  directories instead of granting `~/.docker/cli-plugins` or plugin directories, so plugin
  discovery follows the host CLI's own resolution on every layout (Docker Desktop, Homebrew,
  Linux system directories).
```

- [ ] **Step 4: Verify and commit (only this task's files)**

```bash
pnpm run format:check
pnpm run typecheck
```

Expected: both succeed (docs-only change; no unit or integration run in this task).

```bash
git add docs/features/docker-access.md docs/ARCHITECTURE.md docs/TESTING.md
git diff --cached --stat   # must list exactly these three files
git commit -m "Document the Compose boundary and Docker client configuration directory (#40)"
```
