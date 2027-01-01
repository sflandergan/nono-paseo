# List only the agent's own containers

Issue: [#63](https://github.com/sflandergan/nono-paseo/issues/63)

## Problem

`GET /containers/json` through the Docker daemon proxy returns a reduced row, without `Labels`, for
every container the agent does not own. The Docker API always sends `Labels`, and testcontainers
12.2.2 reads `container.Labels["org.testcontainers.ryuk"]` on every running container before it
checks `TESTCONTAINERS_RYUK_DISABLED`. It therefore crashes whenever such a container is running.

The reduced rows also let an agent test guesses about other containers' labels: a `label` filter
makes the row appear only when the guess is right.

## Goal

The container list returns exactly the agent's own containers that match the client's query, each
row as the daemon sent it. Containers the agent does not own are absent, as in the volume list.

## Non-goals

- Hiding that another container exists. Inspecting one by name still answers that it does not
  belong to this agent, and the `before` and `since` list filters still accept its name.
- Supporting Ryuk. It needs the Docker socket mounted, which the Docker request policy refuses; the
  plugin already sets `TESTCONTAINERS_RYUK_DISABLED=true`.
- Changing the network list, the volume list, or any other route's replies.

## Architecture

All production changes are in `src/runtime-security/docker-access/request-policy/`.

### Request: owner label filter

The `container-list` route policy gains a `decide` that adds `nono-paseo.agent=<agent id>` to the
`label` entry of the client's `filters` and forwards the result. Docker requires every `label`
filter to match, so this only narrows the client's query.

Docker applies `limit` before the proxy sees the reply. Without this filter, `docker ps -n 1` would
be empty whenever a container the agent does not own is the newest.

`GET /events` already parses, validates, and extends its filters this way in
`daemon-route-policies.ts`. Move that logic into its own module, used by both route policies:

- Name the module after the owner label filter it builds, following `docs/CODING_GUIDELINES.md`.
- Denial messages name the route they concern. The messages for events do not change.
- Behaviour for events does not change.

### Reply: ownership check

`filterContainerList` keeps only rows whose `Id` is one of the agent's Docker objects, using
`isAgentContainer`. The host-side record alone decides ownership; the owner label filter is never
trusted for it. A row that is not an object is dropped. A body that is not an array passes through
unchanged, as today.

Remove `VISIBLE_FIELDS_OF_OTHER_CONTAINERS` and `visibleFieldsOf`.

## Data flow

1. The route matches, and the proxy provisions the agent's Docker builder as today (ADR 0006).
2. The policy validates the client's `filters` and adds the owner label filter.
3. The daemon applies all filters, then `limit`.
4. The proxy drops every row that is not one of the agent's Docker objects.

## Error handling

- Absent or empty `filters`: the owner label filter is the only filter.
- `filters` that is not a JSON object, repeats a key, or has a `label` entry that is neither a list
  of strings nor a map: the proxy refuses the request as malformed, as it does for events.
- Any other filter passes through unchanged, and the daemon judges it.
- Daemon error replies pass through unchanged.

## Consequences for agents

- An agent no longer sees which other container holds a port or name. Docker's conflict error on
  create or start still reports the conflict.
- `docker ps -a` shows the agent's containers, including its Docker builder, and nothing else.

## Testing

Unit tests, replacing those for reduced rows:

- Own rows are returned whole and in order; other containers' rows and non-object rows are omitted.
- A container carrying the agent's owner label but missing from its Docker objects is omitted.
- The owner label filter is added when `filters` is absent, empty, or has no `label` entry, and when
  `label` is a list or a map. The client's own filters are kept.
- Malformed `filters` are refused.
- `all`, `limit`, and `size` are forwarded unchanged.
- The existing events tests pass with their expectations unchanged.

Existing proxy tests that expect reduced rows or an unmodified list query are updated.

Docker integration, in `test/integration/scenarios/docker-access.ts`:

1. The agent runs `docker ps -a`, which provisions its Docker builder.
2. The agent starts a container. The harness then starts a newer one on the host daemon.
3. `docker ps -a` in the sandbox shows the agent's container and not the harness's.
4. `docker ps -n 1` in the sandbox shows the agent's container.

Verification: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, and the Docker integration
suite.

## Documentation

- `README.md`: replace "shown in full only to that agent (other containers appear as reduced
  listing rows)" with the statement that only that agent's listings show them.
- `docs/features/docker-access.md`: state that the container list contains only the agent's own
  containers.
- `docs/adr/0006-provision-docker-builder-on-container-list.md`: add a short dated note that reduced
  rows were removed by #63. Its provisioning decision stands.
- No new ADR or glossary term.

## Rollout

No configuration, saved-state, or migration change. Every container created through the proxy or by
the plugin already carries the owner label. Rollback is reverting the change.

## UI Design

ui-design: not-required

## Open questions

None.
