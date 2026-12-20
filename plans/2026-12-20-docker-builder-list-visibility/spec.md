# Docker builder visibility in the container list

- Issue: [#41](https://github.com/sflandergan/nono-paseo/issues/41) — `docker ps -a` hides the
  plugin's own buildx builder container
- Date: 2026-12-20
- Status: Draft for review

## Goal

From an agent's first Docker use, `docker ps`/`docker ps -a` through the agent's Docker daemon
proxy shows the agent's own Docker builder as a real, whole listing row — identical in identity
and state to what a following inspect or buildx connection sees — so agents and consumers can
verify the builder the same way they verify any other container.

## Background and evidence

Investigation for #41 established that the container list does not hide the builder:

- `filterContainerList`
  (`src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts`)
  maps every daemon row; the agent's own rows are returned whole and other containers' rows are
  reduced to visible fields. No row is dropped and there is no builder-specific branch.
- The Docker builder is recorded as one of the agent's Agent Docker objects at creation, so once
  it exists its row is returned whole.
- The builder is provisioned lazily: only a container inspect naming it (which buildx makes
  before connecting) creates or starts it
  (`docker-daemon-proxy/provision-docker-builder-on-inspect.ts`). Before that first inspect the
  container does not exist, so a list legitimately shows nothing — this, not filtering, explains
  the empty `docker ps -a` in #41 (the daemon had no other containers at that moment).
- Reproduced end-to-end (fake daemon + real proxy + real `docker ps` CLI, and a real sandboxed
  agent): list before provisioning shows no builder; inspect through the proxy provisions it;
  list afterwards shows it whole, identical to a direct daemon list.

A related cosmetic defect: reduced rows for other containers omit `Created`, so `docker ps`
renders their creation time as the Unix epoch ("57 years ago").

## Non-goals

- Docker CLI plugin discovery inside the sandbox (`docker buildx`/`docker compose` unknown
  command on hosts whose plugins live under `~/.docker/cli-plugins`): tracked separately in
  #36, #37, and #38. This spec adds no sandbox grants and does not change `DOCKER_CONFIG`
  provisioning.
- Eagerly creating the builder at agent launch.
- Synthesizing a placeholder ("fake") container row in list replies. Every list row must
  originate from the daemon; the proxy only trims fields. A synthesized row would carry an ID
  and state the daemon never assigned, inconsistent with a following inspect.
- Changing cross-agent container visibility beyond adding `Created` to the reduced-row fields
  (other containers' rows remain reduced; the agent's own rows remain whole).
- Changing the inspect-triggered provisioning path's failure behavior (500 reply) or the Docker
  builder's creation configuration, image, idle timeout, or removal on archive.

## Architecture

The existing provisioning step in the HTTP request relay gains a second trigger; no new
components are introduced.

- `provision-docker-builder-on-inspect.ts` is generalized (its module and function renamed to
  reflect both triggers): after route matching and before the request is decided or forwarded,
  it provisions the agent's Docker builder when the matched route is either
  - `container-inspect` naming the Docker builder (existing behavior, unchanged), or
  - `container-list` (`GET /containers/json`), regardless of query parameters.
- Provisioning itself is unchanged: the existing per-agent provisioner adopts the existing
  builder container or creates it, records it as an Agent Docker object, and starts it if
  stopped. Concurrent or repeated provisioning keeps the provisioner's current semantics.
- No `buildx ls`-specific trigger: the proxy observes only the API calls a client makes, never
  the client command itself. Buildx reaches a `docker-container://` node by inspecting its
  container before connecting — the same path `buildx build` uses — so the existing inspect
  trigger covers `buildx ls` (verified by the integration expectation under Testing; the named
  fallback there covers the contrary finding).
- `VISIBLE_FIELDS_OF_OTHER_CONTAINERS` gains `Created`, so reduced rows render a real creation
  time instead of the epoch. The owning agent's rows are unaffected (already whole).

Domain language is unchanged: this spec introduces no new glossary terms. The builder remains
the **Docker builder** (glossary term), one of the agent's Agent Docker objects.

## Data flow

1. Agent runs `docker ps` (or any client issues `GET /containers/json`): the relay matches the
   `container-list` route.
2. The generalized provisioning step provisions the agent's Docker builder (create/adopt +
   record + start) before the request is decided.
3. The list request is decided, forwarded to the daemon, and the reply is shaped by
   `filterContainerList` as today: the builder row is present and whole (its ID is in the
   agent's snapshot because provisioning recorded it), other agents' rows reduced including
   `Created`.
4. The inspect path is unchanged: buildx inspect still provisions first, then is decided and
   forwarded.

## Error handling

- **Provisioning failure on container-list:** the list is still decided and forwarded; the
  failure is logged as a warning naming the Docker builder preparation. A read-only listing
  must not fail wholesale, nor hide the agent's other containers, because builder preparation
  failed. The builder row is simply absent until a later provision succeeds.
- **Provisioning failure on container-inspect:** unchanged — 500 reply starting
  `nono-paseo: could not prepare the agent's Docker builder:`, visible to buildx.
- **Daemon unreachable / unusable socket:** unchanged — launches proceed without Docker access
  and requests get the current unreachable replies; the provisioning step runs inside the proxy
  only for matched routes of a running proxy.
- **Idle-stopped builder:** a list provisions (restarts) it, exactly like an inspect, so plain
  `docker ps` shows it running. It idles out again after the existing idle timeout.
- **Provisioning races:** repeated/concurrent lists and inspects share the provisioner's
  existing adopt-or-create behavior; no new locking is introduced by this spec.

## Security considerations

- No new sandbox grants, routes, or daemon capabilities. Provisioning on list creates only the
  agent's own Docker builder, with the provisioner's existing unprivileged configuration
  (ADR 0004); the list route itself remains read-only against the daemon.
- The invariant that list rows originate from the daemon is preserved (no synthesized rows).
- Adding `Created` to reduced rows discloses other containers' creation timestamps to the
  agent. Their reduced `Status` field already discloses relative age ("Up 2 hours"), and
  `Names`/`Image`/`Ports` are already visible; `Created` adds no new category of information.

## Testing expectations

Per `docs/TESTING.md` (TDD, lowest layer that observes the behavior):

- Proxy-level tests with the fake daemon fixture:
  - A container list issued before any inspect provisions the Docker builder and shows its row
    whole in the reply.
  - A container list whose provisioning fails still returns 200 with the daemon's rows (builder
    absent): assert this observable outcome, not the logged warning.
  - Existing inspect-provisioning tests (create/record/start, stopped-builder restart, 500 on
    failure, no creation for other containers) pass unchanged.
- Route-policy test: reduced rows now include `Created`; agent rows unchanged.
- Integration (existing Docker suite, whose image carries system-wide CLI plugins): on a fresh
  sandboxed agent, `docker ps -a` shows the agent's builder before any build, and
  `docker buildx ls` reports the `nono-paseo` builder. The expected traversal is the existing
  inspect trigger (buildx inspects the builder container by name before connecting). If `buildx
  ls` turns out to reach the builder only by exec-create into it, the fallback within this
  spec's provisioning step is to also provision on exec-create targeting the builder by name —
  recorded as a finding for the implementation plan, not silently dropped.
- Gate: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
  `pnpm test:integration`.

## Documentation and decisions

- Record the broadened provisioning trigger as ADR 0006, extending ADR 0004 (provisioning on
  first inspect **or** first container list), and index it in `docs/adr/index.md`. ADR 0004's
  text is not rewritten.
- Update `docs/features/docker-access.md`: the builder is created/started when buildx inspects
  it **or when the agent lists containers**, stopped after the idle timeout, removed on archive;
  and update its Main Packages entry point and Non-obvious Decisions provisioning bullet for the
  renamed provisioning module.
- Update the README's Docker builder lifecycle wording to match.
- Glossary (`docs/contexts/runtime-security/CONTEXT.md`): no change — no new terms.

## Rollout and migration

- No state migration: the per-agent Agent Docker objects file format is unchanged (builder
  recording already exists).
- Behavior change applies to agents opened after the plugin update: their first container list
  creates/starts the builder. Builders of agents that never list containers or build are
  unaffected; idle-stopped builders restart on the next list.
- Rollback is reverting the relay trigger and the `Created` field; builders already created are
  ordinary Agent Docker objects and are removed on archive as today.

## Alternatives considered

- **Provision eagerly at agent launch:** rejected — creates a container for agents that may
  never use Docker, and unawaited creation still races an immediate `docker ps`, while awaited
  creation can delay agent opening on an image pull.
- **Synthesized placeholder row before provisioning:** rejected — fabricated ID/state in the
  trusted proxy, inconsistent with the real container a following inspect creates, and requires
  reimplementing daemon filter semantics.
- **Documentation only (keep lazy provisioning):** rejected — leaves the #41 verification
  confusion in place; agents reasonably check `ps`/`buildx ls` before their first build.

## Open questions

None blocking. The `docker buildx ls` traversal noted under Testing expectations is resolved
during implementation and recorded in the plan.

Deferred policy question (recorded during brainstorm): whether other containers should appear
in an agent's list at all — even redacted — was questioned (sandbox model: agents see only
their own Agent Docker objects; networks, volumes, and events already work that way). No
rationale for the current reduced-row visibility is recorded in ADR 0003, PR #22, or the
introducing commit; `Ports` in the visible-field set suggests a possible port-conflict
diagnosis intent. Decision for this spec: keep the existing listing unchanged (beyond adding
`Created`). Revisit deliberately — with the port-conflict question answered — in a follow-up
issue and ADR before any visibility change.

## UI Design

ui-design: not-required
