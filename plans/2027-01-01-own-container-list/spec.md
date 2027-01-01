# Keep labels on other containers in the container list

Issue: [#63](https://github.com/sflandergan/nono-paseo/issues/63)

## Problem

`GET /containers/json` through the Docker daemon proxy returns the agent's own containers whole and
reduces every other container's row to a fixed set of fields. That set lacks `Labels`, which the
Docker API always sends. testcontainers 12.2.2 reads `container.Labels["org.testcontainers.ryuk"]`
on every running container, even with `TESTCONTAINERS_RYUK_DISABLED=true`, so it crashes whenever a
container the agent does not own is running.

## Goal

Other containers' rows in the container list carry the `Labels` the daemon sent, so clients that
read labels from every row work.

## Non-goals

- Hiding other containers from the list. They stay visible as reduced rows.
- Changing the container list request, including its `filters` and `limit`.
- Showing any other field of other containers, such as `Mounts` or `Command`.
- Supporting Ryuk. It needs the Docker socket mounted, which the Docker request policy refuses.

## Design

Add `Labels` to `VISIBLE_FIELDS_OF_OTHER_CONTAINERS` in
`src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts`.
The value passes through unchanged. As for every visible field, a row the daemon sent without
`Labels` stays without it.

Labels still decide nothing: the host-side set of the agent's Docker objects alone determines what
the agent may reach.

### Alternatives rejected

- **Empty `Labels` on other containers' rows:** stops the crash but reports labelled containers as
  unlabelled.
- **Omitting other containers from the list:** changes what agents can see, which the issue does not
  ask for, and needs a rewritten request so that `limit` still works.

## Testing

Unit tests only; the behavior is observable in the route policy and the proxy's reply:

- The route policy returns another container's labels unchanged and still omits its mounts and
  command.
- The proxy's reply to a container list carries another container's labels. The fake Docker daemon's
  list rows gain `Labels`, which real Docker always sends.

## Documentation

`docs/adr/0006-provision-docker-builder-on-container-list.md` gets a dated note that reduced rows
also carry `Labels`. The README and feature maps stay correct as written. No new ADR or glossary
term.

## Rollout

No configuration, saved-state, or migration change. Rollback is reverting the change.

## UI Design

ui-design: not-required
