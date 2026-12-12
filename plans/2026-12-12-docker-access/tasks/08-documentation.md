# 08 — Document Docker access

**Objective:** README, architecture/trust-boundary docs, the feature capability map, and the testing manual check describe the shipped Docker access behavior and its limits.

**Branch:** `feature/14-docker-access`. This is a documentation-only task: no application checks are required (per `docs/TESTING.md`).

**Files:**
- Modify: `README.md`
- Modify: `docs/ARCHITECTURE.md`
- Create: `docs/features/docker-access.md`
- Modify: `docs/features/index.md`
- Modify: `docs/TESTING.md`

**Interfaces:**
- Consumes: behavior shipped by tasks 01–07 (wording below is final; do not paraphrase the refusals or the Linux limitation).
- Produces: no code changes.

- [ ] **Step 1: Update the README prerequisites and launch prefix**

In `README.md` prerequisites list, after the OpenCode binary bullet, add:

```markdown
- A Docker daemon reachable at a unix socket (`DOCKER_HOST=unix://…` or `/var/run/docker.sock`).
  Optional: without a usable socket the agent still opens, just without Docker access.
```

In the launch-prefix code block under "Effective filesystem access", change the last line from

```text
  --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--read GIT_DIRECTORY --read GIT_COMMON_DIRECTORY] --
```

to

```text
  --workdir ROOT --allow ROOT --allow /tmp --read OPENCODE_RUNTIME_DIRECTORY [--read GIT_DIRECTORY --read GIT_COMMON_DIRECTORY] [--allow-unix-socket DOCKER_PROXY_SOCKET] --
```

and after the "Effective filesystem access is the union of:" list (before the "The read-only launch
grants are additive." paragraph), add:

```markdown
- When Docker access is available for the agent (see below), a connect-only grant for that agent's
  Docker proxy socket. Without a usable daemon socket the prefix is exactly as shown without the
  bracketed grant.
```

- [ ] **Step 2: Add the README Docker access section**

Add a new section after "Effective filesystem access" (before "## Paseo home and the OpenCode
runtime directory"):

```markdown
## Docker access

Covered openings always have Docker access through a per-agent filtering proxy that runs inside
the Paseo daemon process. The sandboxed agent never receives the real daemon socket: it gets a
connect-only grant for the proxy socket under `<PASEO_HOME>/nono-paseo/docker/`, plus
`DOCKER_HOST=unix://<proxy socket>`, `TESTCONTAINERS_RYUK_DISABLED=true`, and `DOCKER_BUILDKIT=0`.
The proxy is default-deny and checks every request body, so Docker cannot widen the file access
nono enforces:

- Works: image pull/list/inspect/tag/remove/load/save, legacy-builder `docker build` with a
  client-sent context, creating and operating containers the agent itself created, `docker exec`
  into those containers, and networks and named volumes the agent created. Anonymous volumes become
  generated agent volumes (`nono-paseo-<hash>-anon-<n>`).
- Refused with a `nono-paseo:` error: host bind mounts of any kind (including the workspace —
  files enter containers through the build context, `docker cp`, or archive uploads that the
  sandboxed client reads under nono), `--privileged`, added capabilities, devices, host
  namespaces (`--network host`, `--pid host`, …), exec into containers the agent did not create,
  builds from a remote context or with `--network host`, prune/commit/export/push operations,
  plugins, swarm/services/secrets, and BuildKit (`/session`, `/grpc`). A test suite that itself
  bind-mounts a host directory into a container is therefore refused.

Containers, execs, networks, and volumes an agent creates are its agent Docker resources: the
proxy recognises them by full ID, they survive the agent closing and reopening (the proxy keeps
listening until the agent is archived), they are shown in full only to that agent (other
containers appear as reduced listing rows), and they are removed when the agent is archived. If no usable daemon socket exists, or
the proxy cannot start, the agent still opens — without Docker access — and the reason is logged.
The decision is recorded in
[ADR 0003](docs/adr/0003-docker-access-through-filtering-proxy.md).

Limitations:

- **Linux:** nono does not mediate pathname unix-socket connects by default, so a sandbox whose
  user can reach `/var/run/docker.sock` (for example through the `docker` group) can bypass the
  proxy and reach the daemon directly. This gap predates Docker access and is tracked in
  [#21](https://github.com/sflandergan/nono-paseo/issues/21). On macOS, Seatbelt already denies
  connecting to the raw daemon socket, so the proxy is the only path.
- Only the legacy builder is supported; BuildKit builds are refused (tracked in
  [#20](https://github.com/sflandergan/nono-paseo/issues/20)).
- There is no per-project or per-workspace switch; Docker access is always on for covered
  openings (tracked in [#19](https://github.com/sflandergan/nono-paseo/issues/19)).
- Containers keep the sandbox's network reach, plus `host.docker.internal`, which on Docker
  Desktop also reaches services listening on the host's loopback interface; the image cache is
  shared between agents.

Rollback: reverting the plugin version removes the proxy. Leftover agent Docker resources carry
the `nono-paseo.agent` label and can be removed with
`docker rm -f $(docker ps -aq --filter label=nono-paseo.agent)`,
`docker network rm $(docker network ls -q --filter label=nono-paseo.agent)`, and
`docker volume rm $(docker volume ls -q --filter label=nono-paseo.agent)`; generated anonymous
volumes are named `nono-paseo-*-anon-*`. The records under
`<PASEO_HOME>/nono-paseo/docker/agents/` can then be deleted.
```

- [ ] **Step 3: Update the architecture doc**

In `docs/ARCHITECTURE.md`:

1. Opening paragraph: replace

```markdown
nono-paseo is a server-only Paseo plugin. It contributes one `agent.open.before` hook that routes
covered OpenCode launches through nono and its official `nolabs-ai/opencode` profile; Paseo starts
the sandboxed server.
```

with

```markdown
nono-paseo is a server-only Paseo plugin. It contributes agent lifecycle hooks that route covered
OpenCode launches through nono and its official `nolabs-ai/opencode` profile, and mediate those
agents' Docker access through a per-agent filtering proxy; Paseo starts the sandboxed server.
```

2. Ownership table: append a row after the `nono-paseo` row:

```markdown
| nono-paseo (Docker access) | The per-agent Docker proxy on a plugin-owned unix socket, its strict request policy, the agent Docker resource records, and the proxy and resource lifecycle across open and archive |
```

3. Hook boundary section: replace the first sentence

```markdown
The server entrypoint registers one hook and returns its cleanup: disabling the plugin removes its
contribution.
```

with

```markdown
The server entrypoint registers the `agent.open.before` and `agent.archive.after` hooks and
returns its cleanup: disabling the plugin removes its contribution, closes every Docker proxy
listener, and keeps all agent Docker resources and records. There is no close hook: an agent's
proxy keeps listening until the agent is archived, so a reopen never races a close.
```

4. Process and trust boundary section: append at the end of the section:

```markdown
The Docker proxy is trusted host code with root-equivalent daemon access; its policy is the only
barrier between Docker access and host files. On macOS, Seatbelt already denies connecting to the
raw daemon socket, so the proxy is the only path to Docker. On Linux, nono does not mediate
pathname unix-socket connects by default, so a sandbox whose user can reach the daemon socket can
bypass the proxy; that gap predates Docker access, is out of scope, and is tracked in issue #21
(see [ADR 0003](adr/0003-docker-access-through-filtering-proxy.md)).
```

5. Source section ("## Source and installable artifact"): append this sentence at the end of the
section's paragraph (after the sentence ending "tests, fixtures, and build tooling are not part of
the artifact."):

```markdown
Docker access lives beside profile application in `src/runtime-security/container-access/`, with
tests under `test/runtime-security/container-access/`.
```

- [ ] **Step 4: Add the Docker access feature map**

Create `docs/features/docker-access.md`:

```markdown
# Docker access feature map

Docker access lets a covered OpenCode agent use the host Docker daemon (the `docker` CLI and
Testcontainers-style libraries) without the daemon becoming a way around nono's file access. A
per-agent filtering proxy runs in the Paseo daemon process on a plugin-owned unix socket under
`<PASEO_HOME>/nono-paseo/docker/`; covered launches receive a connect-only grant for that socket
and `DOCKER_HOST` pointing at it, and the proxy is the only path to the daemon. It is default-deny:
checked bodies are parsed strictly (duplicate and case-variant keys and unreviewed fields are
refused) and re-serialised before forwarding, host bind mounts and privileged/host-namespace
containers are refused, every container and network name is resolved to its full ID through the
daemon before the check, and operations are restricted to agent Docker resources (containers,
execs, networks, and volumes the agent created through its proxy), which persist across openings
and are removed on archive. When no usable daemon socket exists the launch proceeds without Docker
access. Paseo owns agent lifecycle, nono owns sandbox enforcement, and this plugin owns the proxy,
the policy, and the agent Docker resource records. The Linux raw-socket bypass gap is documented in the README and
tracked in issue #21.

## Main Packages and Entry Points

- `src/index.server.ts` — registers the `agent.open.before` and `agent.archive.after` hooks and
  returns the cleanup that closes every proxy listener.
- `src/runtime-security/container-access/` — Docker access: daemon endpoint resolution
  (`docker-endpoint.ts`), agent Docker resource records (`agent-docker-resources.ts`), the pure
  request policy (`policy.ts` with `routes.ts`, `checked-json.ts`, `docker-api-version.ts`,
  `decisions.ts`, `field-rules.ts`, `general-rules.ts`, `references.ts`, `create-rules.ts`,
  `resource-rules.ts`, `listing-filters.ts`), the unix-socket HTTP proxy (`proxy.ts`,
  `upstream.ts`, `reference-resolution.ts`, `proxy-responses.ts`), and lifecycle wiring
  (`container-access.ts`).

## Non-obvious Decisions

- [ADR 0003](../adr/0003-docker-access-through-filtering-proxy.md) — mediate Docker access through
  a per-agent filtering proxy instead of granting the raw socket: on macOS the sandbox already
  cannot reach the daemon socket, and on Linux the remaining raw-socket gap predates the feature
  and is tracked separately (#21).
- Only the legacy builder is supported; BuildKit (`/session`, `/grpc`) is refused (#20), and there
  is no per-project enablement switch (#19).
- Anonymous volumes become generated agent volumes (`nono-paseo-<hash>-anon-<n>`) instead of being
  refused or left untracked, so archive cleanup finds them.
- The proxy advertises at most the reviewed Docker API version (1.56) and only the legacy builder;
  requests are forwarded at the client's version when it is not newer, otherwise refused.
- The proxy keeps listening from the agent's first opening until it is archived; there is no close
  hook.
- Failed proxy setup never refuses a launch: the agent opens without Docker access and the reason
  is logged.
```

In `docs/features/index.md`, append:

```markdown
- [Docker access](docker-access.md) — mediates a covered agent's Docker use through a per-agent
  filtering proxy on a plugin-owned socket, restricting it to the agent's own Docker resources with
  no host bind mounts, privileged containers, or BuildKit.
```

- [ ] **Step 5: Update the testing doc**

In `docs/TESTING.md`:

1. Under "Where tests live", after the profile-application line add:

```markdown
- Unit tests: `test/runtime-security/container-access/`
```

2. Append a new section at the end:

```markdown
## Manual macOS Docker check

The integration suite runs the Paseo daemon in a Linux container and needs a host Docker socket
that its group can write (Docker Desktop and a default Linux engine both qualify). On macOS with
Docker Desktop, verify Docker access by hand once per release:

1. In a covered agent, `docker ps` works through the proxy.
2. In the same agent, connecting to the raw daemon socket fails:
   `DOCKER_HOST=unix:///var/run/docker.sock docker ps` reports a permission error (Seatbelt
   denies the connect), proving the proxy is the only path.
3. In the same agent, a legacy `docker build` of a two-line Dockerfile succeeds.
4. In the same agent, a Testcontainers-style session succeeds: pull an image, create a container
   with a published port, exec into it, read its logs, copy a file in with `docker cp`, and remove
   it. A suite that bind-mounts a host directory into its containers (such as this repository's
   `pnpm test:integration`) is refused by design.
```

- [ ] **Step 6: Verify the documentation changes**

Run: `grep -n "Docker access" README.md docs/ARCHITECTURE.md docs/features/index.md docs/TESTING.md docs/features/docker-access.md`
Expected: hits in all five files.

Run: `git diff --stat`
Expected: only `README.md`, `docs/ARCHITECTURE.md`, `docs/features/docker-access.md`,
`docs/features/index.md`, `docs/TESTING.md` changed. No application checks (documentation-only).

- [ ] **Step 7: Commit**

```bash
git add README.md docs/ARCHITECTURE.md docs/features/docker-access.md docs/features/index.md docs/TESTING.md
git commit -m "docs: document Docker access"
```
