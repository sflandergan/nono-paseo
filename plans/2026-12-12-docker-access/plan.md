# Docker access for sandboxed OpenCode agents Implementation Plan

> **For implementation agents:** Execute this plan task by task from the files under `tasks/`.

**Goal (spec, "Goal"):** Inside a covered OpenCode agent, `docker run --rm alpine echo ok`, a legacy
`docker build`, and a Testcontainers-style session succeed, while `docker run -v /etc:/h …`,
`--privileged`, and `docker exec` into a container the agent did not create are refused. A suite
that itself needs a host bind mount, such as this repository's `pnpm test:integration`, is refused
by design.

**Architecture:** A new capability beside profile application,
`src/runtime-security/container-access/`, with tests under
`test/runtime-security/container-access/`. One in-process Docker proxy per agent listens on
`<paseo-home>/nono-paseo/docker/<hash>.sock`; covered launches gain a connect-only nono grant for
that socket plus `DOCKER_HOST` pointing at it. The proxy is default-deny: it parses each request
strictly, resolves every container and network name to its full ID through the daemon, applies a
pure policy that compares those IDs with the agent's recorded Docker resources, and forwards its
own re-serialisation to the daemon socket. Module private functions are plain non-exported
functions; `src/` has no classes.

**Tech Stack:** TypeScript (NodeNext, `node:http` and `node:net` over unix sockets), the existing
nono launch construction, `node:test` unit tests, the Testcontainers integration suite.

## Global Constraints

Every task includes these rules from `spec.md`.

- Socket: `<paseo-home>/nono-paseo/docker/<shortAgentHash(agentId)>.sock`, directory mode 0700,
  socket mode 0600, path at most 100 characters (macOS limit 104 including the terminator).
- Launch changes only when the agent's proxy is listening: nono argument
  `--allow-unix-socket <socket>` and environment `DOCKER_HOST=unix://<socket>`,
  `TESTCONTAINERS_RYUK_DISABLED=true`, `DOCKER_BUILDKIT=0`, together or not at all. Otherwise the
  launch is identical to a profile-only opening.
- Default deny. Refusal: `403 {"message":"nono-paseo: <reason>"}`; malformed or oversized body
  (over 1 MiB): `400`; a container or network name the daemon does not know: `404`; daemon
  unreachable: `502 nono-paseo: Docker daemon unreachable at <path>`.
- Checked bodies: strict JSON (duplicate keys rejected), exact-case Docker API 1.56 wire field
  names, unreviewed fields refused; the proxy forwards its own serialisation, never the client's
  bytes.
- API versions: a versioned path at or below 1.56 is forwarded at the client's version, a newer one
  is refused; an unversioned path is forwarded at the lower of 1.56 and the daemon's version from
  `/_ping`. The proxy rewrites `Api-Version` and sets `Builder-Version: 1` on ping and caps
  `ApiVersion` in `/version`.
- Ownership is decided on full IDs only, after the daemon resolved every name used in the path,
  query, or body.
- No host bind mounts of any kind; anonymous volumes become generated agent volumes; no BuildKit
  (`/session`, `/grpc`); builds refuse a remote context and host networking.
- Docker access is always on for covered openings; no per-project or per-workspace switch.
- No usable daemon socket or a proxy that cannot start: the launch proceeds without Docker access;
  the reason is logged once. An unsaved record stays in memory and is logged; it never crashes the
  Paseo daemon.
- Lifecycle: no close hook; the proxy listens from the first opening until `agent.archive.after`,
  which stops it and removes containers, then networks, then volumes; the first hook of a plugin
  process starts a background sweep for archived and missing agents; plugin cleanup closes every
  listener and keeps all resources.
- Branch: the existing scoped branch `feature/14-docker-access`; `git-publish` reuses its PR.
- UI design: the spec marker is `ui-design: not-required`; no UI artifacts belong to this plan.

## Decisions

These are settled; implementers do not reopen them.

1. **Image pull parameters (user decision).** `POST /images/create` accepts `fromImage`, `tag`, and
   `platform` only. The Docker CLI and Testcontainers send `tag` explicitly.
2. **Anonymous volumes (user decision, recorded in the spec).** A bare container path in `Binds`,
   a top-level `Volumes` entry, and a volume mount without `Source` are rewritten to
   `nono-paseo-<shortAgentHash>-anon-<n>`; the proxy records the name after a successful create.
3. **Predefined networks (user decision).** `bridge` and `none` may be joined, connected, and
   inspected (inspect shows only the agent's containers); `host` is refused everywhere.
4. **API versions (user decision: negotiate and cap).** `REVIEWED_DOCKER_API_VERSION = "1.56"`,
   observed on the planning host (Docker 29.9.3). Task 02 re-checks the host before committing.
5. **Full-ID ownership (review finding).** Names are never remembered or trusted: a name can be
   reused after `--rm` or a rename. The proxy resolves names per request (task 05), the policy
   rewrites bodies and paths to full IDs (tasks 02–04), and the daemon receives the IDs.
6. **Builds (user decision).** Legacy builds are allowed with a client-sent context. Only `remote`
   and `networkmode=host` (and `container:` modes) are refused; a named network mode must be one of
   the agent's networks.
7. **Close race (user decision: listen until archive).** `agent.close.after` is not registered, so
   a reopen never finds its socket removed by a late close hook.
8. **Loopback reach (user decision).** `host.docker.internal` reaching host loopback on Docker
   Desktop is an accepted residual; no further network lockdown in this feature.
9. **Domain term (user decision).** "Agent Docker resource" replaces the glossary's "Owned object".
   Code names follow it (`AgentDockerResources`, `agent-docker-resources.ts`). The glossary in
   `docs/contexts/runtime-security/CONTEXT.md` and ADR 0003 are updated separately through
   `/brainstorm`, not by this plan.
10. **Plugin-start sweep trigger.** The SDK gives the contribution no Paseo API at registration;
    only hook contexts carry `context.paseo`. The sweep starts on the first hook, in the
    background, and uses `context.paseo.agents.ref(id).refresh()`; task 06 lists the two SDK facts
    to confirm before writing it.
11. **Integration socket access.** The test container keeps all capabilities dropped and
    `no-new-privileges`; it runs as `paseo:<socket group>`, with the group read from a helper
    container (task 07). No root, no image-time group changes.

## Docs used

- `plans/2026-12-12-docker-access/spec.md` (issue #14)
- `docs/agents/planner.md`, `docs/agents/review-plan.md`, `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`,
  `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md`
- `docs/adr/0003-docker-access-through-filtering-proxy.md`, `docs/adr/index.md`,
  `docs/features/profile-application.md`, `docs/features/index.md`
- `docs/TESTING.md` (TDD; gate order typecheck → test → build → test:integration),
  `docs/CODING_GUIDELINES.md` (narrowing at boundaries, named exports, kebab-case modules, no
  `any`, 40-line function audit), `docs/LOGGING.md` (empty)
- Paseo SDK as installed (`@getpaseo/plugin` 0.18.2, `dist/server/lifecycle.d.ts`):
  `agent.open.before` payload `{ request }` and waits; `agent.archive.after` payload
  `{ agent, archivedAt }` and does not wait; `addHook` returns a cleanup function.
- Docker CLI 29.10 request bodies captured against a fake daemon socket during plan review
  (embedded in task 04).

## Verification baseline

Per `docs/TESTING.md`, for code changes in order: `pnpm run typecheck`, `pnpm test`, `pnpm build`,
`pnpm test:integration`. Each task runs its focused tests and `pnpm run typecheck`; task 06 also
runs `pnpm test`; task 07 runs the full gate; task 08 is documentation-only.

## Task overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 01 | Resolve the Docker endpoint and record agent Docker resources | Endpoint resolution with a stated reason when unusable; per-agent resource records by full ID, persisted atomically, with saves that never reject. | `src/runtime-security/container-access/docker-endpoint.ts`, `src/runtime-security/container-access/agent-docker-resources.ts`, their tests, `package.json` | `node --test test/runtime-security/container-access/docker-endpoint.test.ts test/runtime-security/container-access/agent-docker-resources.test.ts` | [tasks/01-docker-endpoint-and-agent-docker-resources.md](tasks/01-docker-endpoint-and-agent-docker-resources.md) |
| 02 | Request parsing, routes, API versions, and general Docker routes | Strict JSON, safe path decoding, declarative route table, version negotiation, reference collection, field checker, and rules for routes without agent resources. | `checked-json.ts`, `docker-api-version.ts`, `routes.ts`, `decisions.ts`, `field-rules.ts`, `general-rules.ts`, `policy.ts`, `policy-test-support.ts`, their tests | `node --test test/runtime-security/container-access/checked-json.test.ts test/runtime-security/container-access/policy.test.ts` | [tasks/02-request-policy-core.md](tasks/02-request-policy-core.md) |
| 03 | Enforce creation rules | Container, exec, network, and volume creation checked by wire field names, names rewritten to full IDs, anonymous volumes generated, owner label added. | `references.ts`, `create-rules.ts`, `policy.ts`, `create-rules.test.ts` | `node --test test/runtime-security/container-access/create-rules.test.ts test/runtime-security/container-access/policy.test.ts` | [tasks/03-create-rules.md](tasks/03-create-rules.md) |
| 04 | Restrict resource routes and filter listings | Routes on existing resources limited to the agent's own, events limited by label, listings filtered, real Docker CLI requests pass. | `resource-rules.ts`, `listing-filters.ts`, `policy.ts`, `resource-rules.test.ts`, `listing-filters.test.ts`, `docker-cli-requests.test.ts` | `node --test test/runtime-security/container-access/*.test.ts` | [tasks/04-agent-resource-routes-and-listings.md](tasks/04-agent-resource-routes-and-listings.md) |
| 05 | Add the filtering Docker proxy | Unix-socket proxy: per-request checks, name resolution, forwarding, recording, filtering, version capping, upgrade piping after an allowed request. | `upstream.ts`, `reference-resolution.ts`, `proxy-responses.ts`, `proxy.ts`, `fake-docker-daemon.ts`, `proxy.test.ts` | `node --test test/runtime-security/container-access/proxy.test.ts` | [tasks/05-docker-proxy.md](tasks/05-docker-proxy.md) |
| 06 | Wire Docker access into the lifecycle and the launch | Open and archive hooks, background sweep, cleanup, socket grant and environment together or not at all, long-function audit. | `container-access.ts`, `src/index.server.ts`, `apply-profile.ts`, `nono.ts`, `opencode-runtime-directory.ts`, `container-access.test.ts` | `node --test test/runtime-security/container-access/container-access.test.ts` and `pnpm test` | [tasks/06-lifecycle-and-launch-wiring.md](tasks/06-lifecycle-and-launch-wiring.md) |
| 07 | Verify Docker access in sandboxed agents | Harness mounts the socket without root, adds the Docker CLI; real turns prove run, network and volume use, refusals, reopen survival, and archive removal. | `test/integration/Dockerfile`, `test/integration/support/container.ts`, `test/integration/scenarios/docker-access.ts`, `test/integration/profile-application.test.ts` | `pnpm build` then `pnpm test:integration` | [tasks/07-integration-harness-and-scenarios.md](tasks/07-integration-harness-and-scenarios.md) |
| 08 | Document Docker access | README, architecture and trust boundary, feature map, and the manual macOS check describe the shipped behaviour and limits. | `README.md`, `docs/ARCHITECTURE.md`, `docs/features/docker-access.md`, `docs/features/index.md`, `docs/TESTING.md` | `git diff --stat` review; documentation-only | [tasks/08-documentation.md](tasks/08-documentation.md) |

Module paths in the table without a directory are under `src/runtime-security/container-access/`
(source) or `test/runtime-security/container-access/` (tests).

## Spec coverage

- Architecture units: tasks 01–06. Lifecycle table: task 06. Request policy: tasks 02–04; proxy
  mechanics: task 05. Error handling: tasks 01, 05, 06. Security boundary documentation: task 08.
- Unit testing expectations: tasks 01–06, including the Docker CLI request fixtures (task 04) and
  the lifecycle assertions that the socket is outside the workspace and that nothing is removed
  without archive (task 06).
- Integration expectations: task 07. Manual macOS check (legacy build, Testcontainers-style
  session, raw socket denied): task 08. Rollout documentation: task 08.
- Implementation verification items: nono environment passthrough and the `~/.docker` fallback
  (task 07, step 5); the reviewed API version re-check (task 02); the `refresh()` and hook-context
  checks (task 06, step 6).
- Follow-up issues #19, #20, #21 stay out of scope and are named in the documentation (task 08).
