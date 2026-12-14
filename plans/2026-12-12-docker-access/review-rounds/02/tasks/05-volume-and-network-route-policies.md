# 05 — Volume and network route policies

**Objective:** Volume and network routes have Docker route policies, and a volume create never makes the agent the owner of a volume that already exists.

**Branch:** `feature/14-docker-access`.

**Findings:** F1, F2, F4, F7, F9.

**Dependencies:** task 03. **Required context:** `plan.md` "Design".

**Files (new):**
- `src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/network-route-policies.ts`
- `src/runtime-security/docker-access/request-policy/docker-object-field-policies.ts` — shared leaf: `agentContainerReference`
- `src/runtime-security/docker-access/request-policy/network-endpoint-fields.ts` — shared leaf: the reviewed endpoint settings of one network (used here and by container create in task 07)
- `test/runtime-security/docker-access/request-policy/{volume,network}-route-policies.test.ts`, `docker-object-field-policies.test.ts`

**Files (modify):** `request-policy/docker-route-policies.ts` (add both arrays).

**Read first (rule content to port):** `policy/volumes.ts` (`VOLUME_CREATE_FIELDS`,
`filterVolumeList`, `decideVolumeOperation`), `policy/networks.ts` (`NETWORK_CREATE_FIELDS`,
`ENDPOINT_FIELDS`, `filterNetworkList`, `filterNetworkInspect`, `networkMembershipChange`,
`withSourceId`), `allowed-fields.ts` (`agentContainerEntry`), `test/.../policy-volumes.test.ts`,
`policy-networks.test.ts`, `docker-cli-requests.test.ts` (network and volume cases).

## Shared leaf policies

`agentContainerReference(options)` — a `DockerFieldPolicy` for a string `<container>[:<suffix>]`
or, with `{ suffix: false }`, a string that is only the container reference (`Container` in a
network connect):
- `references`: the container reference of the part before the first `:`; a value that is not a
  string or not a valid reference names nothing.
- `review`: not a string → forbidden `<field> must be a string`; a malformed reference → not-found
  `no such container: <value>`; the daemon's ID not in the agent's containers → forbidden
  `<field> names container "<source>", which does not belong to this agent`.
- `forward`: `<full ID>[:<suffix>]`; with `{ keepNameAsAlias: true }` and no suffix,
  `<full ID>:<source>` (Docker would otherwise alias a link by the long ID). Document that rule in
  a comment at the point it is implemented.
`network-endpoint-fields.ts` exports `networkEndpointFields: DockerFieldPolicies` ported from
`ENDPOINT_FIELDS` (`IPAMConfig` nested with `IPv4Address`/`IPv6Address` `text` and `LinkLocalIPs`
`unrestricted`; `Links` a list of `agentContainerReference({ keepNameAsAlias: true })`; `DriverOpts`,
`NetworkID`, `EndpointID` `mustBeEmpty`; the rest `unrestricted`).

## Route policies

Volumes (header: "Route policies for volume endpoints"):

| Route name | Methods | Path | Query | Body | decide / response |
|---|---|---|---|---|---|
| `volume-list` | GET | `/volumes` | `filters` | none | `body`: keep only `Volumes` entries whose `Name` is the agent's; any other body shape is returned unchanged |
| `volume-create` | POST | `/volumes/create` | none | json: `Name` (`unusedVolumeName`), `Driver` `oneOf(["","local"])`, `DriverOpts` `mustBeEmpty`, `Labels` `clientLabels`, `ClusterVolumeSpec` `mustBeEmpty` | `decide`: allow with `withOwnerLabel`; `changes`: `created` volume named by the reply's `Name` (a name that does not parse changes nothing) |
| `volume-inspect` | GET | `/volumes/{volume}` | none | none | `decide`: `denyUnlessAgentVolume` |
| `volume-remove` | DELETE | `/volumes/{volume}` | `force` | none | `decide`: `denyUnlessAgentVolume`; `changes`: `removed` volume of the path |

`unusedVolumeName` is a `DockerFieldPolicy` (in `volume-route-policies.ts`):
- `references`: the `VolumeName` of a string value that parses (`volumeNames`).
- `review`: a non-string → forbidden `Name must be a string`; a string that is not a valid volume
  name → malformed `volume name "<n>" is not valid`; the daemon reports it exists
  (`volumeExists`) **and it is not already one of the agent's volumes** → forbidden
  `volume "<n>" already exists`. An agent re-creating its own volume stays allowed (Docker's create
  is idempotent for the same name). An absent `Name` is allowed (the daemon generates one).

Networks (header: "Route policies for network endpoints"):

| Route name | Methods | Path | Query | Body | decide / response |
|---|---|---|---|---|---|
| `network-list` | GET | `/networks` | `filters` | none | `body`: keep the agent's networks and the predefined `bridge`, `host`, `none` (by name), each with `Containers` reduced to the agent's containers |
| `network-create` | POST | `/networks/create` | none | json: ported `NETWORK_CREATE_FIELDS` (`Name` `text`; `Driver` `oneOf(["","bridge"])`; `Scope` `oneOf(["","local"])`; `EnableIPv4`, `EnableIPv6`, `Internal`, `Attachable` `unrestricted`; `IPAM` nested; `Ingress`, `ConfigOnly`, `ConfigFrom` `mustBeEmpty`; `Options` nested with only `com.docker.network.driver.mtu` `text`; `Labels` `clientLabels`) | `decide`: allow with `withOwnerLabel`; `changes`: `created` network named by the reply's `Id` |
| `network-inspect` | GET | `/networks/{network}` | `verbose`, `scope` | none | `decide`: `denyUnlessAgentOrSharedNetwork`; `body`: `Containers` reduced to the agent's containers |
| `network-remove` | DELETE | `/networks/{network}` | none | none | `decide`: `denyUnlessAgentNetwork`; `changes`: `removed` network (the path network's resolved ID) |
| `network-connect` | POST | `/networks/{network}/connect` | none | json: `Container` `agentContainerReference({ suffix: false })`, `EndpointConfig` nested `networkEndpointFields` | `decide`: `denyUnlessAgentOrSharedNetwork` |
| `network-disconnect` | POST | `/networks/{network}/disconnect` | none | json: `Container` `agentContainerReference({ suffix: false })`, `Force` `unrestricted` | `decide`: `denyUnlessAgentOrSharedNetwork` |

Keep the old reason string for a connect body that names a container that is not the agent's if a
test outside the policy tests (`docker-daemon-proxy.test.ts`, `docker-access.test.ts`, the integration
scenario) asserts it (`grep -rn "does not belong to this agent" test`); otherwise adopt the unified
`agentContainerReference` message and list the change in the task report.

## Steps

- [x] **Step 1: Failing tests first** (titles start with the route name in brackets; allow cases
  assert forwarded path/query/body; deny cases assert status and exact reason). Run
  `node --test test/runtime-security/docker-access/request-policy/{volume,network}-route-policies.test.ts test/runtime-security/docker-access/request-policy/docker-object-field-policies.test.ts` — fail.
  - `docker-object-field-policies`: references from a name, a short ID, a full ID and `name:alias`;
    review allow/forbidden/not-found/wrong type; forward by full ID with suffix, with and without
    `keepNameAsAlias`; a value that is not a string names nothing.
  - `[volume-create]` (**F1**): a name the daemon already knows and another agent owns is refused;
    a name the daemon knows that is not recorded for any agent (a pre-existing host volume) is
    refused; the agent's own existing volume is allowed; a new name is allowed with the owner label
    and the forwarded body has no extra fields; no `Name` allowed; a non-string and an invalid
    name denied; `Driver: "overlay"`, `DriverOpts`, a reserved label, `ClusterVolumeSpec`, an
    unreviewed field and any query parameter are each denied; the reply `Name` becomes a `created`
    change and a reply without a usable `Name` changes nothing.
  - `[volume-list]`, `[volume-inspect]`, `[volume-remove]`: the agent's volume is allowed; another
    volume denied; the removal is a `removed` change; list filtering keeps only the agent's volumes
    and leaves a non-matching body shape unchanged.
  - `[network-create]`: the cases of the old `policy-networks.test.ts` plus `Options` other than
    MTU, `Driver: "overlay"`, `Ingress`, `ConfigFrom` denied; the label is added.
  - `[network-inspect]`: the agent's network, `bridge` and `none` allowed; `host` and another
    agent's network denied; `Containers` reduced to the agent's containers.
  - `[network-list]`: agent's networks plus `bridge`, `host`, `none`; per-row `Containers` reduced
    (assert the rows' `Containers`, not only the names).
  - `[network-connect]` / `[network-disconnect]`: the agent's container by name, short ID and full ID
    is forwarded by full ID; another agent's container denied; a network that is not the agent's or
    shared denied; `EndpointConfig.Links` rewritten with the alias rule; `EndpointConfig.NetworkID`
    non-empty denied; a name that now resolves to another agent's container denied.
  - `[network-remove]`: the agent's network allowed, `bridge` denied, a `removed` change.

- [x] **Step 2: Implement** the leaf policies and both route-policy files; register them.

- [x] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test` exit 0.

- [x] **Step 4: Format and audit.** `pnpm exec prettier --write` on the created/changed files. Report
  every exported declaration and any function over 40 lines with file and line; each file has a
  header and the section order; no mutation of an argument (`withOwnerLabel` returns a new body).

- [x] **Step 5: Commit.**
  ```bash
  git add src test
  git commit -m "feat: add Docker route policies for volumes and networks"
  ```
