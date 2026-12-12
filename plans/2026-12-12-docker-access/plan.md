# Docker access for sandboxed OpenCode agents Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** A sandboxed OpenCode agent can use Docker (the `docker` CLI and Testcontainers-style
libraries) to build images and run integration tests, without Docker becoming a way around the file
access nono enforces; `pnpm test:integration` runs from inside a covered agent, while
`docker run -v /etc:/h …`, `--privileged`, and `docker exec` into a container the agent did not
create are refused.

**Architecture:** A new capability beside profile application,
`src/runtime-security/container-access/`, with tests under
`test/runtime-security/container-access/`. One in-process per-agent Docker proxy listens on a
plugin-owned unix socket under `<paseo-home>/nono-paseo/docker/`; covered launches gain a
connect-only nono grant for that socket plus `DOCKER_HOST` pointing at it, and nothing else changes.
The proxy is default-deny: a pure policy validates strictly parsed bodies, an ownership record
(persisted per agent, host-side) restricts operations to owned objects, and the proxy forwards its
own re-serialisation to the upstream daemon socket it resolved on the trusted host.

**Tech Stack:** TypeScript (NodeNext, `node:http`/`node:net` unix sockets), existing nono launch
construction, `node:test` unit tests, Testcontainers integration suite.

## Global Constraints

Copied from the approved spec (`spec.md`); every task implicitly includes these lines.

- Socket location: `<paseo-home>/nono-paseo/docker/<hash(agentId)>.sock`, directory mode 0700, never
  under `/tmp` or a sandbox-writable grant; hash short enough for the 104-byte macOS socket limit.
- Launch changes only when a Docker proxy is listening for the agent, otherwise launch is
  byte-identical: nono arg `--allow-unix-socket <proxy socket>`; env `DOCKER_HOST=unix://<proxy
  socket>`, `TESTCONTAINERS_RYUK_DISABLED=true`, `DOCKER_BUILDKIT=0`. Grant and env together or not
  at all.
- Default deny. Denial: HTTP 403 `{"message":"nono-paseo: <reason>"}`.
- Checked bodies: JSON up to 1 MiB; exact-case keys only; case-variant key, duplicate key, or
  unreviewed field in a checked object is denied; proxy forwards its own re-serialisation, never
  original bytes. Versioned paths accepted up to the pinned reviewed API version; newer denied;
  unversioned paths forwarded as the pinned version.
- No host bind mounts of any kind (including the workspace); no BuildKit (`/session`, `/grpc`);
  only the legacy builder.
- Docker access is always on for covered openings; no per-project/per-workspace configuration.
- No usable upstream unix socket, or proxy setup failure: launch proceeds without Docker access,
  logged once/warning, never refuses the launch. Upstream unreachable at request time: 502
  `nono-paseo: Docker daemon unreachable at <path>`. Malformed/oversized body: 400. Unreadable
  ownership record: treated as empty, warning logged.
- Lifecycle: turn end keeps proxy and objects; `agent.close.after` closes listener, keeps objects;
  `agent.open.before` re-listens at the same path (stale socket file removed first); archive stops
  proxy, removes containers then networks then volumes, deletes record; plugin start sweeps records
  of archived/missing agents; plugin cleanup closes all listeners, keeps objects.
- Branch: work on the existing scoped branch `feature/14-docker-access`, never directly on `main`.
  Reuse the branch's existing PR; `git-publish` only ensures one exists.
- UI design: spec marker is `ui-design: not-required`. No UI artifacts, previews, or
  ui-integration evidence are part of this plan.

## Decisions and assumptions resolved during planning

These resolve the spec's two-reading sentences and verification items. They are part of the plan;
implementers do not re-open them.

1. **User decision — image pull parameters.** Spec text: `POST /images/create` with `fromImage`
   only. Resolution (user-confirmed during planning): allow query parameters `fromImage`, `tag`,
   and `platform`; deny every other parameter. Rationale: omitting a tag means `latest`
   semantically, but the `docker` CLI and Testcontainers send `tag=latest` (or the requested tag)
   explicitly on the wire, so a strict `fromImage`-only allowlist would refuse the pulls the Goal
   requires to succeed.
2. **User decision — anonymous volumes.** Spec text: Binds may contain only owned named volumes.
   Resolution (user-proposed during planning): anonymous volumes are allowed by rewriting them to
   generated owned named volumes. A Binds entry with a single path segment, a volume `Mounts`
   entry with empty `Source`, and each non-empty top-level `Volumes` entry are rewritten by the
   policy to a generated name `nono-paseo-<shortAgentHash>-anon-<sequence>` (sequence persisted in
   the ownership record); the proxy records that name as owned after a successful create, so
   archive cleanup removes it and rollback searches find it by the prefix. Host paths, relative
   paths, and `~` paths stay denied. This deliberately extends the spec sentence; the spec file
   itself is not changed by this plan.
3. **User decision — predefined networks.** `bridge` and `none` may be referenced by container
   create and connected/inspected; `host` is denied everywhere (connect, create references),
   consistent with `NetworkMode=host` denial. Listings still show the predefined rows.
4. **Assumption — pinned API version.** `PINNED_API_VERSION = "1.56"`, verified on the planning
   host: `docker version` reports Server APIVersion 1.56 (Docker 29.9.3, Docker Desktop 4.99.0).
   The task that introduces the constant re-runs that command and updates the constant only if the
   host reports a different version, recording the observed value in the commit message.
5. **Assumption — plugin-start sweep trigger.** The Paseo SDK gives the plugin contribution no
   `PaseoApi` handle at registration time (`PluginServerContext` in
   `node_modules/@getpaseo/plugin/dist/server/contracts.d.ts`); only hook contexts carry
   `context.paseo`. The sweep therefore runs once per plugin process on the first hook that carries
   a context, before that hook's own work, using `context.paseo.agents.ref(id).refresh()` per
   recorded agent. See `src/runtime-security/container-access/container-access.ts` in task 06.
6. **Assumption — one extra internal unit.** Besides the spec's five units, the plan adds
   `upstream.ts`, a small unix-socket JSON client shared by proxy name resolution and lifecycle
   removal. It changes no specified behavior.
7. **Assumption — integration socket access.** The disposable Paseo container joins the host socket
   group via a build-arg gid. If the probe in task 07 shows Docker Desktop socket permissions do
   not admit the unprivileged user that way, the stated fallback in that task (root chmod inside
   the disposable container only) is used. Either way the harness stays disposable-test-only.

## Docs used

- `plans/2026-12-12-docker-access/spec.md` (approved spec, issue #14)
- `docs/agents/planner.md`, `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`,
  `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md` (glossary already defines
  Agent, Sandbox, Docker access, Docker proxy, Owned object, Host bind mount — no new domain terms
  are introduced, so no glossary or domain-modeling change is needed)
- `docs/adr/0003-docker-access-through-filtering-proxy.md`, `docs/adr/index.md`,
  `docs/features/profile-application.md`, `docs/features/index.md`
- `docs/TESTING.md` (TDD; unit tests under `test/runtime-security/<area>/`; integration in
  `test/integration/`; gate order typecheck → test → build → test:integration), `docs/LOGGING.md`,
  `docs/CODING_GUIDELINES.md` (unknown-narrowing at boundaries, named exports, kebab-case modules,
  exported declarations document contracts, 40-line function audit)
- Paseo SDK types as installed: `node_modules/@getpaseo/plugin/dist/server/lifecycle.d.ts`
  (`agent.close.after` and `agent.archive.after` payloads are `{agent}` objects;
  `agent.open.before` payload is `{request}`), `contracts.d.ts` (contribution returns cleanup)

## Verification baseline

Per `docs/TESTING.md`, in order, for code changes: `pnpm run typecheck`, `pnpm test`,
`pnpm build`, `pnpm test:integration`. Documentation-only changes need no application checks.
Each task below runs its focused tests plus `pnpm run typecheck`; task 07 runs the full gate
including `pnpm test:integration`; task 08 is docs-only.

## Task overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 01 | Resolve upstream endpoint and persist owned objects | Endpoint resolution rules and the per-agent ownership record (persisted objects, in-memory exec IDs, atomic writes) exist and are tested. | `src/runtime-security/container-access/docker-endpoint.ts`, `src/runtime-security/container-access/ownership.ts`, `test/runtime-security/container-access/docker-endpoint.test.ts`, `test/runtime-security/container-access/ownership.test.ts`, `package.json` | `node --test test/runtime-security/container-access/docker-endpoint.test.ts test/runtime-security/container-access/ownership.test.ts` | [tasks/01-upstream-endpoint-and-ownership-store.md](tasks/01-upstream-endpoint-and-ownership-store.md) |
| 02 | Strict Docker request policy core | Default-deny policy with strict duplicate-rejecting JSON parsing, pinned-version handling, always-allowed routes, image pull rules, and legacy build query rules. | `src/runtime-security/container-access/policy.ts`, `test/runtime-security/container-access/policy.test.ts` | `node --test test/runtime-security/container-access/policy.test.ts` | [tasks/02-strict-policy-core.md](tasks/02-strict-policy-core.md) |
| 03 | Enforce container creation rules | Container/exec/network/volume create validation per the spec tables, label injection, anonymous-volume rewrite to prefixed owned names. | `src/runtime-security/container-access/policy.ts`, `test/runtime-security/container-access/policy.test.ts` | `node --test test/runtime-security/container-access/policy.test.ts` | [tasks/03-create-rules.md](tasks/03-create-rules.md) |
| 04 | Restrict routes to owned objects | Owned-object route decisions, exec/network/volume operations, events label filter, and pure listing-filter functions. | `src/runtime-security/container-access/policy.ts`, `test/runtime-security/container-access/policy.test.ts` | `node --test test/runtime-security/container-access/policy.test.ts` | [tasks/04-owned-object-routes-and-listings.md](tasks/04-owned-object-routes-and-listings.md) |
| 05 | Add the filtering Docker proxy | Per-agent unix-socket HTTP proxy: checked forwarding, name resolution, recording, listing filters, hijack piping, 502/400/403 mapping. | `src/runtime-security/container-access/proxy.ts`, `src/runtime-security/container-access/upstream.ts`, `test/runtime-security/container-access/proxy.test.ts` | `node --test test/runtime-security/container-access/proxy.test.ts` | [tasks/05-docker-proxy.md](tasks/05-docker-proxy.md) |
| 06 | Wire Docker access into lifecycle and launch | `agent.open.before`/`close.after`/`archive.after` hooks, plugin-start sweep, cleanup, launch grant+env together or not at all. | `src/runtime-security/container-access/container-access.ts`, `src/index.server.ts`, `src/runtime-security/profile-application/apply-profile.ts`, `src/runtime-security/profile-application/nono.ts`, `src/runtime-security/profile-application/opencode-runtime-directory.ts`, `test/runtime-security/container-access/container-access.test.ts` | `node --test test/runtime-security/container-access/container-access.test.ts` and `pnpm test` | [tasks/06-lifecycle-and-launch-wiring.md](tasks/06-lifecycle-and-launch-wiring.md) |
| 07 | Verify Docker access in sandboxed agents | Integration harness mounts the host socket with group access and adds the Docker CLI; real sandboxed turns prove allow, host-bind/privileged/exec denials, and archive cleanup. | `test/integration/Dockerfile`, `test/integration/support/container.ts`, `test/integration/scenarios/docker-access.ts`, `test/integration/profile-application.test.ts` | `pnpm run build` then `pnpm test:integration` | [tasks/07-integration-harness-and-scenarios.md](tasks/07-integration-harness-and-scenarios.md) |
| 08 | Document Docker access | README, architecture/trust-boundary, feature capability map, and testing manual check describe the shipped behavior and limits. | `README.md`, `docs/ARCHITECTURE.md`, `docs/features/docker-access.md`, `docs/features/index.md`, `docs/TESTING.md` | `git diff --stat` review; no application checks (docs-only) | [tasks/08-documentation.md](tasks/08-documentation.md) |

## Self-review notes

- Spec coverage: architecture units (tasks 01–06), lifecycle table (06), request policy (02–04,
  proxy mechanics 05), error handling (01, 05, 06), security boundary docs (08), unit testing
  expectations (01–06 per-file), integration expectations (07), manual macOS check (08), rollout
  docs (08). Follow-up issues #19/#20/#21 are out of scope and only named in docs (08).
- The spec's "Open questions" verification items are resolved as stated assumptions 4–7 above and
  the legacy-build/`~/.docker` behavior is exercised by task 07's real `docker run` turn; if the
  CLI fails under the profile, task 07's fallback step for a plugin-owned empty `DOCKER_CONFIG`
  directory applies (see that task file).
