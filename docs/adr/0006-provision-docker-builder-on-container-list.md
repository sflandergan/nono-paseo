# ADR 0006 — Provision the Docker builder on the first container list as well as the first inspect

Status: Accepted 2026-12-21.

## Context

Issue #41: an agent's first `docker ps -a` through its Docker daemon proxy showed no Docker
builder, which read as if the proxy hid it. Investigation showed the list does not hide it:
the container list returns the agent's own rows whole, and the Docker builder is recorded as
one of the agent's Agent Docker objects once it exists. The builder was provisioned lazily —
only a container inspect naming it, which buildx makes before connecting, created or started
it — so before that first inspect the container did not exist and a list legitimately showed
nothing. Agents reasonably check `docker ps`/`docker buildx ls` before their first build,
and a missing builder there undermines verifying the builder the same way as any other
container. Reduced rows for other containers also omitted `Created`, so `docker ps` rendered
their creation time as the Unix epoch ("57 years ago").

## Decision

The daemon proxy's provisioning step — after route matching, before the request is decided
or forwarded — provisions the agent's Docker builder on either of two triggers:

- a container inspect naming the Docker builder (unchanged; a provisioning failure answers
  the inspect with a 500 starting `nono-paseo: could not prepare the agent's Docker
  builder:`), or
- a container list (`GET /containers/json`), regardless of query parameters. A provisioning
  failure here is only logged with the same message; the listing is still decided and
  forwarded, with the Docker builder absent until a later provision succeeds. A read-only
  listing must not fail wholesale because builder preparation failed.

Provisioning itself is unchanged: the per-agent provisioner adopts the existing builder
container or creates it, records it as an Agent Docker object, and starts it if stopped, so
an idle-stopped builder restarts on a list exactly as on an inspect. No placeholder row is
synthesized: every list row originates from the daemon and the proxy only trims fields, so
the builder row matches what a following inspect sees. Reduced rows for other containers
gain `Created`; their other fields stay reduced and the agent's own rows stay whole.

`docker buildx ls` on a fresh agent reaches the Docker builder by inspecting it by name — the
same traversal `docker buildx build` makes — so the existing inspect trigger covers it. The
Docker integration scenario proves it by running `docker buildx ls` as a fresh agent's first
Docker operation and finding the builder provisioned. No other trigger is added.

This adds a provisioning trigger to the per-agent Docker builder introduced by ADR 0004; ADR
0004's text is not rewritten.

## Consequences

- An agent's first `docker ps`/`docker ps -a` creates and starts its Docker builder (and may
  wait for that creation/start), so the builder is verifiable before the first build. The
  builder then idles out after the existing idle timeout and restarts on the next list or
  inspect.
- Every container list re-arms the Docker builder's idle timer, so a client that lists
  containers regularly (for example a `docker ps` loop) keeps the builder running.
- Provisioning has no overall deadline. When the daemon socket accepts connections but never
  answers, a list waits for the 15 s timeout of each sequential provisioning request before it
  is decided.
- Builders of agents that never list containers or build are unaffected. No state migration:
  the per-agent Agent Docker objects file format is unchanged.
- Reduced listing rows disclose other containers' creation timestamps. Their `Status`
  already discloses relative age and `Names`/`Image`/`Ports` are already visible, so this
  adds no new category of information.
- Rollback is reverting the container-list branch of the provisioning step and the `Created`
  field. Builders already created are ordinary Agent Docker objects and are removed on archive as
  today.

Note added 2027-01-01 (#63): reduced rows for other containers also carry `Labels`, because clients
such as testcontainers read labels from every row.
