# 07 — Docker request policy per object kind

**Objective:** The Docker request policy is one module per Docker object kind plus a small dispatcher, its outcome is a Docker policy decision (allow / deny), every network and container-mode constant exists once, and judging a request is pure.

**Branch:** `feature/14-docker-access`.

**Findings:** F2, F3, F5 (network names, container-mode prefix), F7; feedback U1b, T-create-rules:1/333, T-general-rules:1, T-field-rules:1, T-decisions:1/23/29.

**Dependencies:** tasks 03–06.

## Target layout (`src/runtime-security/docker-access/`)

| New module | Owns | Takes over from |
|---|---|---|
| `docker-request-policy.ts` | `judgeDockerRequest` (two stages: `readDockerRequest` → `DockerRequestReading`, then `judgeDockerRequest(reading, objects, resolved)`), route dispatch table, API-version rule | `policy.ts` |
| `docker-routes.ts` | Route table, path splitting/decoding, `RouteKind` | `routes.ts` |
| `docker-policy-decision.ts` | `DockerPolicyDecision` = `Allow \| Deny`; `allow(...)`, `deny(reason, status)` with `status: "forbidden" \| "malformed" \| "not-found"`; forward-path building | `decisions.ts` (decision part) |
| `allowed-fields.ts` | Field allowlist checks: `checkAllowedFields`, `anyValue`, `mustBeEmpty`, `stringValue`, `oneOf`, `objectWith`, `listOf`, case-variant reason | `field-rules.ts` |
| `docker-object-resolution.ts` | `ResolvedDockerObjects` interface (container/network/exec answers) and the daemon lookups | `reference-resolution.ts`, `decisions.ts` (`ResolvedReferences`, `ReferenceSet`, `NetworkIdentity`) |
| `policy/containers.ts` | Container create (fields, host config, mounts, binds, labels, namespace modes), container operations/update/remove/archive, container references and full-ID rewriting in create bodies, container listing filter | `create-rules.ts`, `resource-rules.ts`, `references.ts`, `listing-filters.ts` (container parts) |
| `policy/exec-instances.ts` | Exec create, start, resize, inspect | `create-rules.ts`, `resource-rules.ts` |
| `policy/networks.ts` | `DEFAULT_DOCKER_BRIDGE_NETWORK = "bridge"`, the "no networking" mode `none`, the always-denied `host`, network create/inspect/remove/connect/disconnect, network references and full-ID rewriting, network list/inspect filtering, endpoint fields | `create-rules.ts`, `resource-rules.ts`, `references.ts`, `listing-filters.ts` (network parts), `general-rules.ts` (build network mode) |
| `policy/volumes.ts` | Volume create/inspect/remove, volume listing filter, anonymous-volume rewriting | `create-rules.ts`, `resource-rules.ts`, `listing-filters.ts` |
| `policy/images.ts` | Image pull/list/inspect/history/tag/remove/load/save, distribution, legacy build, registry login | `general-rules.ts` |
| `policy/daemon-info.ts` | Ping, version, info, events (owner-label filter) | `general-rules.ts`, `resource-rules.ts` |
| `owner-label.ts` | `OWNER_LABEL`, reserved `nono-paseo.` prefix, `withOwnerLabel` | `create-rules.ts` |

Delete (`git rm`) `policy.ts`, `decisions.ts`, `create-rules.ts`, `resource-rules.ts`,
`general-rules.ts`, `field-rules.ts`, `references.ts`, `listing-filters.ts`, `routes.ts` once their
content has moved.

## Rules

- **Names** follow the glossary: "Docker policy decision", "allow"/"deny"; no `decision`,
  `Handling`, `problem`, `RuleContext`, `AllowOptions`, `allowAsRequested`,
  `pathContainerProblem`. Use names that state the rule, e.g. `denyUnlessAgentContainer`,
  `ownershipDenial`, `forwardUnchanged`, `onlyQueryParameters([...])`.
- **Network constants exist once**, in `policy/networks.ts`, with the meaning made explicit:
  the default Docker bridge network may be joined/inspected/connected without owning it; `none`
  is "no networking" and always allowed as a network mode; `host` is always denied; `""`/`default`
  mean the daemon default. Today's five lists (`SHARED_NETWORK_NAMES`, `PREDEFINED_NETWORK_NAMES`,
  `BUILD_MODES_WITHOUT_LOOKUP`, `SHARED_PREDEFINED_NETWORKS`, `LISTED_PREDEFINED_NETWORKS`) are
  replaced by predicates there (`isDefaultDockerBridgeNetwork`, `isNoNetworking`, `isHostNetwork`,
  `isDaemonDefaultNetworkMode`) — preserve each call site's current behaviour exactly, including
  listing `host` in network listings and allowing inspect of `none`.
- `CONTAINER_MODE_PREFIX` ("container:") exists once, in `policy/containers.ts`.
- **Value objects:** references are `ContainerReference`/`NetworkReference`; ownership checks take
  `ContainerId`/`NetworkId`/`VolumeName`. Rewriting a body to full IDs uses only resolved IDs; a
  reference that did not resolve is never forwarded (today's `?? source` / `?? reference.value`
  fallbacks are removed — the first stage already denies unknown references as not found).
- **Purity (F7):** `judgeDockerRequest` performs no I/O and changes no state. Container create no
  longer calls `reserveAnonymousVolumeName`; it returns
  `allow({ ..., anonymousVolumeSlots: n, completeBody: (names: readonly VolumeName[]) => body })`
  (or an equivalent explicit "names needed" shape) and the Docker daemon proxy reserves `n` names
  from the agent's Docker objects and completes the body before forwarding (task 08 wires it; in
  this task the proxy calls the completion directly so behaviour is unchanged).
- Response filtering and ownership updates per kind (`filterContainerList`, `afterContainerCreate`,
  …) are exported from the kind's module; task 08 makes the proxy call them through one table.

## Tests

Move tests with their code, keeping every assertion and test name:
`create-rules.test.ts` and `resource-rules.test.ts` → `policy-containers.test.ts`,
`policy-exec-instances.test.ts`, `policy-networks.test.ts`, `policy-volumes.test.ts` by subject;
`policy.test.ts` → `docker-request-policy.test.ts` (routing, versions, image/build/login cases may
move to `policy-images.test.ts`); `listing-filters.test.ts` cases → the matching kind test;
`docker-cli-requests.test.ts` stays (end-to-end through the policy). `policy-test-support.ts` builds
fixtures with value objects.

Add:
- "judging a container create with anonymous volumes reserves no names" — the agent's Docker
  objects' anonymous-volume counter is unchanged after `judgeDockerRequest`.
- "a container reference the daemon could not resolve is never forwarded" — a resolved-objects
  fake returning `null` yields deny/not-found, never an allow with the name in the body.

## Steps

- [x] **Step 1:** Move tests to the new files and imports (failing). Add the two new tests.
- [x] **Step 2:** Create the modules and move code kind by kind (containers, exec instances,
  networks, volumes, images, daemon info), running `pnpm test` after each kind.
- [x] **Step 3:** Remove the old modules with `git rm`.
  `grep -rnE "SHARED_NETWORK_NAMES|PREDEFINED_NETWORK|BUILD_MODES_WITHOUT_LOOKUP|LISTED_PREDEFINED|DockerDecision\b|RuleContext|pathContainerProblem|allowAsRequested" src test` prints nothing.
  `grep -rn '"container:"' src` matches only `policy/containers.ts`.
- [x] **Step 4: Audit.** For every exported declaration in the new modules, a JSDoc states its
  contract where meaningful; no function body exceeds 40 physical lines (field tables are data, not
  functions). List the exported declarations and any exception in the task report.
- [x] **Step 5: Verify.** `pnpm run typecheck`, `pnpm test` exit 0.
- [x] **Step 6: Commit.**
  ```bash
  git add -A src test
  git commit -m "refactor: organise the Docker request policy by Docker object kind"
  ```
