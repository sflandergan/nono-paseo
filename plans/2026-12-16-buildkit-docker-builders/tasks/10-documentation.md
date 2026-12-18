# Task 10: Documentation

**Objective:** The feature map, architecture notes, README, and agent-facing statements describe BuildKit through the per-agent Docker builder instead of "legacy builder only".

**Dependencies:** tasks 01–09 (the documented behaviour exists). Documentation-only: no application checks are required.

**Files:**
- Modify: `docs/features/docker-access.md`
- Modify: `docs/features/index.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `README.md` (section `## Docker access`)

ADR 0004 and the **Docker builder** glossary term are already committed; `docs/TESTING.md` was updated in task 09.

- [ ] **Step 1: Update `docs/features/docker-access.md`**

1. In the opening bullet list, after the bullet that ends `…removed on archive.`, add:

```markdown
- Image builds use BuildKit through the agent's own Docker builder: a rootless `moby/buildkit`
  container the plugin creates on the agent's behalf, which is one of the agent's Docker objects.
  buildx reaches it with a per-agent buildx configuration (`BUILDX_CONFIG`, `BUILDX_BUILDER=nono-paseo`)
  and an exec into that container; the daemon's own BuildKit (`/grpc`, `/session`) stays refused.
  The Docker builder is created and started when buildx inspects it, stopped after 15 minutes
  without an exec connection, and removed on archive.
```

2. In "Main Packages and Entry Points", add after the `agent-docker-objects-file.ts` entry:

```markdown
- `src/runtime-security/docker-access/docker-builder/` — the Docker builder: its name and pinned
  image, container configuration and daemon calls, provisioning it, the idle watchdog, the
  plugin-wide `DockerBuilders`, and the per-agent buildx builder definition written at launch.
- `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-inspect.ts` —
  the proxy step that provisions the Docker builder when buildx inspects it.
```

3. In "Non-obvious Decisions", replace the bullet `Only the legacy builder is supported; BuildKit (/session, /grpc) is refused (#20), and there is no per-project enablement switch (#19).` with:

```markdown
- [ADR 0004](../adr/0004-buildkit-through-per-agent-docker-builders.md) — BuildKit runs in a
  per-agent rootless Docker builder instead of through the daemon's `/grpc` and `/session`, which
  stay refused. The Docker builder runs with `seccomp=unconfined` (rootless BuildKit needs a user
  namespace) and nothing else widened; only the plugin sets that option, and agents still cannot
  request it. The legacy `POST /build` route is unchanged. There is no per-project enablement
  switch (#19).
- A failed `docker buildx create` at launch is logged and the launch keeps `DOCKER_BUILDKIT=0`
  without the buildx grant, so builds fall back to the legacy builder.
- Provisioning happens on the container inspect that buildx always makes before it connects; a failure
  answers that inspect with a 500 starting `nono-paseo: could not prepare the agent's Docker
  builder:` so buildx stops retrying and shows the reason.
- The Docker builder's idle time is 15 minutes; `NONO_PASEO_DOCKER_BUILDER_IDLE_MS` overrides it for
  the integration suite only. Clean Paseo shutdown does not stop Docker builders; at the next
  plugin start the idle watchdog of each running one of a live agent is started.
```

4. In the existing bullet beginning `The proxy advertises at most the reviewed Docker API version (1.56) and only the legacy builder;` leave the sentence unchanged (plain `docker build` still reaches BuildKit through buildx).

- [ ] **Step 2: Update `docs/features/index.md`**

Change the Docker access entry to end `…restricting it to the agent's own Docker objects with no host bind mounts or privileged containers, and running BuildKit builds in a per-agent rootless Docker builder.`

- [ ] **Step 3: Update `docs/ARCHITECTURE.md`**

In the **nono-paseo** ownership bullet, after `running the per-agent Docker daemon proxy and its Docker request policy.` add ` creating, starting, idling, and removing each agent's Docker builder and writing its buildx builder definition.` (adjust the preceding punctuation so the sentence stays grammatical). In the "Process and trust boundary" paragraph about the Docker daemon proxy, append:

```markdown
The Docker builder is a plugin-created container with `seccomp=unconfined`; a build step that escapes
BuildKit lands in that unprivileged container, and escaping it further needs a kernel exploit against
the Docker host or VM kernel (see [ADR 0004](adr/0004-buildkit-through-per-agent-docker-builders.md)).
```

- [ ] **Step 4: Update `README.md`**

In `## Docker access`:

1. Replace `plus \`DOCKER_HOST=unix://<proxy socket>\`, \`TESTCONTAINERS_RYUK_DISABLED=true\`, and\n\`DOCKER_BUILDKIT=0\`.` with `plus \`DOCKER_HOST=unix://<proxy socket>\`, \`TESTCONTAINERS_RYUK_DISABLED=true\`, a read-write grant for the agent's buildx directory, and \`BUILDX_CONFIG\` / \`BUILDX_BUILDER=nono-paseo\` (without the buildx pieces, \`DOCKER_BUILDKIT=0\` keeps builds on the legacy builder).`
2. In the "Works" bullet, replace `legacy-builder \`docker build\` with a client-sent context` with `\`docker buildx build --load\`, \`docker build\`, and \`docker compose build\` through the agent's Docker builder (including \`# syntax=\` Dockerfiles; needs the \`docker buildx\` plugin on the host and in the sandbox), the legacy \`POST /build\` route with a client-sent context`.
3. In the "Refused" bullet, replace `and BuildKit (\`/session\`, \`/grpc\`)` with `and the daemon's own BuildKit (\`/session\`, \`/grpc\`; use \`--builder nono-paseo\`)`.
4. Add a paragraph after the streaming paragraph:

```markdown
Each agent's Docker builder is a rootless `moby/buildkit` container (pinned by digest, started with
`seccomp=unconfined` and nothing else widened) that the plugin creates on the agent's first build,
stops after 15 minutes without a build, and removes when the agent is archived. It is one of the
agent's Docker objects, so builds cannot reach another agent's builds or the daemon's own BuildKit.
```

- [ ] **Step 5: Commit**

```bash
git add docs README.md
git commit -m "Document BuildKit builds through per-agent Docker builders"
```
