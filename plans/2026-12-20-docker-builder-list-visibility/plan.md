# Docker builder visibility in the container list Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** From an agent's first Docker use, `docker ps`/`docker ps -a` through the agent's Docker
daemon proxy shows the agent's own Docker builder as a real, whole listing row, and reduced rows
for other containers show their real creation time instead of the Unix epoch.

**Architecture:** The existing provisioning step in the HTTP request relay
(`src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts:48`) is generalized
from container-inspect-only to also trigger on container-list, before the request is decided or
forwarded. Provisioning itself is unchanged (the per-agent provisioner adopts or creates the
Docker builder, records it as an Agent Docker object, and starts it). `filterContainerList` then
returns the builder row whole because provisioning recorded its ID, and gains `Created` in the
reduced-row field set. No new components, routes, or sandbox grants.

**Tech Stack:** TypeScript (Node.js `node:test` runner tested with `node --test`), pnpm,
Docker Engine API (reviewed version 1.56), fake-daemon proxy fixtures, Docker integration suite
(`pnpm test:integration`).

## Global Constraints

- Provisioning triggers are exactly: `container-inspect` naming the Docker builder (existing
  behavior, unchanged) and `container-list` (`GET /containers/json`) regardless of query
  parameters. No `buildx ls`-specific trigger unless Task 03's integration finding proves the
  exec-create fallback necessary.
- Provisioning failure on `container-inspect`: unchanged 500 reply starting
  `nono-paseo: could not prepare the agent's Docker builder:`.
- Provisioning failure on `container-list`: the list is still decided and forwarded; the failure
  is logged as a warning with that same message (`nono-paseo: could not prepare the agent's
  Docker builder: <reason>`) and the builder row is simply absent until a later provision
  succeeds.
- Every list row must originate from the daemon; the proxy only trims fields. No synthesized
  placeholder row.
- No new sandbox grants, routes, or daemon capabilities. Provisioning on list creates only the
  agent's own Docker builder with the provisioner's existing unprivileged configuration.
- The agent's own rows stay whole; other containers' rows stay reduced, gaining only `Created`.
  Cross-agent list visibility beyond that is unchanged (deferred policy question in the spec).
- The per-agent Agent Docker objects file format is unchanged; no state migration.
- ADR 0004's text is not rewritten; the broadened trigger is recorded as ADR 0006 extending it.
- Glossary (`docs/contexts/runtime-security/CONTEXT.md`): no new terms, no changes.
- Verification gate (in order): `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
  `pnpm build`, `pnpm test:integration`.

## Docs Used

- `plans/2026-12-20-docker-builder-list-visibility/spec.md` (approved spec, issue #41)
- `docs/agents/planner.md`, `docs/ARCHITECTURE.md`
- `CONTEXT-MAP.md`, `docs/contexts/README.md`,
  `docs/contexts/runtime-security/CONTEXT.md` (Docker builder, Agent Docker object,
  Docker daemon proxy, Docker request policy)
- `docs/adr/index.md`, `docs/adr/0003-docker-access-through-filtering-proxy.md`,
  `docs/adr/0004-buildkit-through-per-agent-docker-builders.md`
- `docs/features/index.md`, `docs/features/docker-access.md`
- `docs/TESTING.md` (TDD, lowest observing layer, gate order, integration image with
  system-wide CLI plugins and 5 s builder idle override)
- `docs/CODING_GUIDELINES.md` (domain naming, one concern per file, header comments,
  callers above callees, 40-line function review threshold)
- `docs/LOGGING.md` (file contains only the heading; the operative rule used here is the
  existing `DockerAccessLogger.warn` contract in
  `src/runtime-security/docker-access/docker-access-logger.ts`)
- `README.md` (Docker builder lifecycle wording, lines 195-199)

## UI Design

ui-design: not-required (spec marker, unchanged). No UI-design artifacts, preview scenarios,
or ui-integration evidence.

## Domain Model

| Glossary term | Implementing modules and types | Value objects introduced or reused |
|---|---|---|
| Docker builder | `AgentDockerBuilder` and `DockerBuilders` in `src/runtime-security/docker-access/docker-builder/docker-builders.ts`; `DockerBuilderProvisioner` in `docker-builder-provisioner.ts`; `provisionDockerBuilderOnInspectOrList` in `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts` (Task 01); `dockerBuilderNameFor` in `docker-builder-name.ts` | Reuses `DockerBuilderName`; introduces no new types |
| Agent Docker object | `AgentDockerObjects` in `src/runtime-security/docker-access/agent-docker-objects.ts` (`snapshot()`, `dockerBuilder()`, `recordDockerBuilder()`); consumed unchanged by the provisioner | Reuses `ContainerId` |
| Docker daemon proxy | `relayHttpRequest` in `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`; `DockerProxyContext` in `docker-request-decision.ts` | Reuses `DockerRouteMatch`, `ContainerReference` (via `targetContainerReference`), `ProxyErrorReply` |
| Docker request policy | `containerOperationRoutePolicies` and `filterContainerList` in `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts` | Reuses `AgentDockerObjectsSnapshot` |

This plan changes production code. It introduces no new domain terms and no new value objects;
the only new names are the renamed provisioning module and function, both named after the
Docker builder they provision (file `provision-docker-builder-on-request.ts`, function
`provisionDockerBuilderOnInspectOrList`).

## Resolved Decisions (zero open questions)

- **Module/function name:** file `provision-docker-builder-on-request.ts`, function
  `provisionDockerBuilderOnInspectOrList` (user-selected mix: short file name, function naming
  both triggers). The shorter file name also survives Task 03's conditional rename of the
  function if the exec-create fallback fires.
- **List-failure warning:** reuse the existing message
  `nono-paseo: could not prepare the agent's Docker builder: <reason>`, logged via
  `context.logger.warn` only on the list path; inspect keeps returning it as the 500 reply.
- **`docker buildx ls` traversal:** Task 03 runs `docker buildx ls` first on a fresh agent as
  the decisive check. If it passes with only the inspect+list triggers, the recorded finding
  is that the inspect trigger covers `buildx ls`. If it fails because the builder was never
  provisioned, Task 03's fallback steps (exact code and tests written there) add exec-create
  provisioning by builder name with inspect-identical 500-on-failure semantics. Either way
  the finding is recorded in ADR 0006 (Task 04 gives the exact sentence for each outcome).

## Task Overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 01 | Provision the Docker builder on container lists | Generalize and rename the relay provisioning step so a container list provisions the Docker builder (log-only on failure) while the inspect path is unchanged | `provision-docker-builder-on-request.ts` (create), `provision-docker-builder-on-inspect.ts` (delete), `http-request-relay.ts`, `docker-request-decision.ts`, `docker-builder-proxy.test.ts` | `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`, `pnpm run typecheck`, `pnpm run format:check` | [tasks/01-provision-docker-builder-on-container-list.md](tasks/01-provision-docker-builder-on-container-list.md) |
| 02 | Show creation time in reduced container rows | Add `Created` to `VISIBLE_FIELDS_OF_OTHER_CONTAINERS`; update route-policy expectations and the fake daemon's list rows | `container-operation-route-policies.ts`, `container-operation-route-policies.test.ts`, `fake-docker-daemon.ts`, `http-request-relay.test.ts` | `node --test` on the route-policy and HTTP-relay test files, `pnpm run typecheck`, `pnpm run format:check` | [tasks/02-show-creation-time-in-reduced-container-rows.md](tasks/02-show-creation-time-in-reduced-container-rows.md) |
| 03 | Prove the builder is visible before the first build | Integration: on fresh agents, `docker ps -a` and `docker buildx ls` each surface the Docker builder before any build; execute the written exec-create fallback only if the buildx-first check proves it necessary | `test/integration/scenarios/docker-builds.ts`; conditionally `provision-docker-builder-on-request.ts`, `http-request-relay.ts`, `docker-builder-proxy.test.ts` | `pnpm run typecheck`, `pnpm build`, `pnpm test:integration` | [tasks/03-prove-builder-visible-before-first-build.md](tasks/03-prove-builder-visible-before-first-build.md) |
| 04 | Record the decision and update docs | ADR 0006 extending ADR 0004, ADR index, `docs/features/docker-access.md`, and README lifecycle wording | `docs/adr/0006-provision-docker-builder-on-container-list.md` (create), `docs/adr/index.md`, `docs/features/docker-access.md`, `README.md` | `grep` for the retired module name; documentation-only change, no application checks | [tasks/04-record-decision-and-update-docs.md](tasks/04-record-decision-and-update-docs.md) |

## Verification Baseline

Run in order for the full gate (Task 03 runs the build and integration parts; Task 04 is
documentation-only):

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run format:check`
4. `pnpm build`
5. `pnpm test:integration`

Focused per-task commands are in each task file. `pnpm test:integration` runs the built
`dist/`, so build first; the suite's single test has a 20-minute timeout
(`test/integration/profile-application.test.ts:23`).

---

## Assumptions

- The user-selected names above (file `provision-docker-builder-on-request.ts`, function
  `provisionDockerBuilderOnInspectOrList`, reused log-only warning message, and the
  inspect+list-with-fallback handling of `docker buildx ls`) were confirmed interactively
  during planning; they are decisions, not assumptions. No other fork remains.
- ADR 0006's date is the implementation date (`date +%F` at Task 04 execution time), matching
  ADR 0005's convention of dating acceptance on the day of recording.
