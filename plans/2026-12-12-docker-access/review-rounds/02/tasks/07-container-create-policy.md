# 07 — Container create policy

**Objective:** Container create is one route policy built from field policies: every name is checked and replaced by its full ID by the field that names it, anonymous volumes become generated agent volumes through a pure builder, and no function changes its input.

**Branch:** `feature/14-docker-access`.

**Findings:** F2, F4, F6, F7, F9; feedback T4906461360, T4906468602, T4906477081.

**Dependencies:** tasks 03, 05, 06. **Required context:** `plan.md` "Design".

**Files (new, under `src/runtime-security/docker-access/request-policy/route-policies/container-create/`):**
- `container-create-policy.ts` — the route policy, `decide`, `daemonResponse`
- `container-config-fields.ts` — the top-level fields of the create body and `NetworkingConfig`
- `host-config-fields.ts` — the `HostConfig` fields
- `network-mode-fields.ts` — `networkMode`, `containerNamespaceMode`, the endpoint-map policy
- `mount-fields.ts` — `Binds`, `Volumes` and `Mounts` field policies
- `anonymous-volumes.ts` — counting and assigning generated anonymous volumes

**Files (tests, new):** `test/runtime-security/docker-access/request-policy/container-create-policy.test.ts` (and one file per source file above when it holds logic of its own: `anonymous-volumes.test.ts`, `network-mode-fields.test.ts`).

**Files (modify):** `request-policy/docker-route-policies.ts` (add `containerCreatePolicy`).

**Read first (rule content to port; old files deleted in task 08):** `policy/containers.ts`
(`CONTAINER_CREATE_FIELDS`, `HOST_CONFIG_FIELDS`, `MOUNT_FIELDS`, `namespaceMode`, `networkMode`,
`bindEntry`, `anonymousVolumeTargets`, `mountType`, `mountEntry`, `containerCreateReferences`,
`useFullIdsInContainerCreate`, `endpointsWithIds`, `afterContainerCreate`), `policy/volumes.ts`
(`anonymousVolumeNames`), `policy/networks.ts` (`networkEndpoints`), `test/.../policy-containers.test.ts`,
`docker-cli-requests.test.ts`, spec rows in `plans/2026-12-12-docker-access/spec.md` ("Container create").

## Route policy

```ts
export const containerCreatePolicy: DockerRoutePolicy = {
  route: { name: "container-create", methods: ["POST"], path: "/containers/create" },
  queryParameters: { name: unrestricted, platform: unrestricted },
  requestBody: { kind: "json", fields: containerConfigFields },
  decide: (request, agent) =>
    allowWithAnonymousVolumes(request, withOwnerLabel(request.body, agent.agentId)),
  daemonResponse: { changes: containerCreateChanges },
};
```
`request.body` in `decide` is the reviewed body with every name already replaced by its full ID.
`containerCreateChanges(daemonBody, context)` returns a `created` change for the reply's `Id`
(parsed as a `ContainerId`; none when it does not parse) and one `created` change per
`context.reservedVolumeNames`.

## Field policies (one declaration per field; replaces the three hand-synced old walks)

Port every entry of the old tables with the same value policy (`anyValue` → `unrestricted`,
`mustBeEmpty`, `oneOf([...])`, `listOf`, `nestedFields`); keep the same reason strings.

- **`networkMode`** (`HostConfig.NetworkMode`): absent/`null` allowed; non-string → `<field> must
  be a string`; `""`, `default`, `bridge`, `none` allowed unchanged; `host` → forbidden
  `NetworkMode host is not allowed for sandboxed containers`; `container:<ref>` → names that
  container (`references`), allowed only for the agent's container (else `NetworkMode shares the
  namespace of a container that does not belong to this agent`), forwarded as `container:<full ID>`;
  any other string is a network reference: allowed only for the agent's network (else `NetworkMode
  names network "<v>", which does not belong to this agent`), forwarded as the full network ID.
- **`containerNamespaceMode(allowed)`** for `PidMode` (`[""]`) and `IpcMode` (`["", "none",
  "private", "shareable"]`): an allowed value, or `container:<ref>` of an agent's container
  (forwarded by full ID); any other value → `<field> value "<v>" is not allowed for sandboxed
  containers`; non-string → `<field> must be a string`.
- **`VolumesFrom`**, **`Links`**: `listOf(agentContainerReference(...))` (Links with
  `keepNameAsAlias: true`). Endpoint `Links` use the same policy via `networkEndpointFields`.
- **`NetworkingConfig.EndpointsConfig`**: `objectKeyedBy(endpointNetworkKey, nestedFields(networkEndpointFields))`.
  `endpointNetworkKey` allows `""`, `default`, `bridge`, `none` unchanged, denies `host`
  (`joining the host network is not allowed`), and treats any other key as a network reference that
  must be the agent's (`network "<k>" does not belong to this agent`), forwarded by full ID. The
  rebuilt map is created with `Object.create(null)`.
- **`Binds`**: `listOf(bindEntry)` — a bare absolute container path is an anonymous volume
  (`anonymous volume target "<v>" must be an absolute container path` otherwise); `<volume>:<path>[:mode]`
  needs one of the agent's volumes (`volume "<v>" does not belong to this agent`); a source that
  starts with `/`, `~` or `.`, is empty, or contains a separator is `host bind mount "<s>" is not
  allowed; mount one of the agent's named volumes instead`; entries must be non-empty strings.
- **`Volumes`**: an object whose keys are absolute container paths (anonymous volumes); a relative
  key → `anonymous volume target "<k>" must be an absolute container path`; not an object →
  `Volumes must be an object`.
- **`Mounts`**: `listOf(mount)` with the ported `MOUNT_FIELDS`: `Type` only `volume` or `tmpfs`
  (`mount type "<t>" is not allowed; only volume and tmpfs mounts are reviewed`); `BindOptions`,
  `ImageOptions`, `ClusterOptions` `mustBeEmpty`; `VolumeOptions` nested (`DriverConfig`, `Subpath`
  `mustBeEmpty`); a tmpfs mount with a `Source` → `a tmpfs mount must not have a Source`; a volume
  mount with a `Source` needs the agent's volume.
- **`Labels`**: `clientLabels`.
- **`HostConfig`**: `nestedFields({ ...resourceLimitFields, …ported entries… })`; `Privileged`,
  `CapAdd`, `Annotations`, `Cgroup`, `Sysctls`, `Runtime`, `Isolation`, `MaskedPaths`,
  `ReadonlyPaths`, `StorageOpt`, `ContainerIDFile` `mustBeEmpty`; `SecurityOpt` a list of
  `oneOf(["no-new-privileges", "no-new-privileges:true"])`; `UTSMode`, `UsernsMode` `oneOf([""])`;
  `CgroupnsMode` `oneOf(["", "private"])`; `VolumeDriver` `oneOf(["", "local"])`; `LogConfig` nested
  (`Type` `oneOf(["", "json-file", "local", "none"])`, `Config` `unrestricted`).

## Anonymous volumes (`anonymous-volumes.ts`)

`allowWithAnonymousVolumes(request, body)` counts the anonymous volumes in the **reviewed** body:
`Binds` entries without `:` (bare paths), every key of `Volumes`, and `Mounts` entries with `Type`
`volume` and no or empty `Source`. With count `0` it returns an Allow whose forwarded body is the
text of `body`. Otherwise it returns an Allow whose forwarded body is a `BodyNeedingVolumeNames`
`{ volumeCount, withNames(names) }`; `withNames` is **pure** (returns text built from a new body;
`body` and the closure's captured data are never changed, so calling it twice with different names
gives two independent results) and assigns names in this order: anonymous `Binds` entries
(`<name>:<path>`), then `Volumes` keys (`<name>:<key>`, appended to `Binds`), then anonymous mounts
(`Source` set). `Volumes` is removed from the forwarded body. A wrong number of names throws
`The container create needs <n> anonymous volume names, but <m> were reserved.`

## Steps

- [x] **Step 1: Failing tests first** (titles start `[container-create]`; allow cases assert the
  forwarded path, query and body; deny cases assert status and exact reason).
  Run `node --test test/runtime-security/docker-access/request-policy/container-create-policy.test.ts test/runtime-security/docker-access/request-policy/anonymous-volumes.test.ts test/runtime-security/docker-access/request-policy/network-mode-fields.test.ts` — fail.
  - Port every case of `policy-containers.test.ts` and the Docker CLI 29 bodies of
    `docker-cli-requests.test.ts` (they must be allowed, with their forwarded bodies asserted, not
    only the outcome).
  - **Bypass regressions (assert the denial reason and status):** `HostConfig.privileged` (case
    variant) names `Privileged`; duplicate `Privileged` keys (malformed); a bind only in
    `HostConfig.Mounts` (`Type: "bind"`); volume `DriverConfig`; a reserved `nono-paseo.` label; an
    encoded path separator in the path container; a container name reused by another container
    (`reused-name`); a network name that now resolves to another agent's network; a `__proto__` key
    in `NetworkingConfig.EndpointsConfig` stays data.
  - **Names to IDs:** `VolumesFrom`, `Links` (with and without alias), `PidMode`/`IpcMode`/
    `NetworkMode` `container:<name>`, a user network in `NetworkMode`, endpoint networks and endpoint
    links are each forwarded by full ID; another agent's object in each position is denied.
  - **Cases the old tests lacked:** `IpcMode` allowed and denied values; `PidMode:
    container:<agent's container>` allowed and `container:<other>` denied; a malformed link
    reference denied not-found; a `Mounts` volume of another agent denied; a tmpfs mount with a
    `Source` denied; `BindOptions` non-empty denied; two or more anonymous volumes across `Binds`,
    `Volumes` and `Mounts` in one create get names 1..n in the documented order; `withNames` called
    twice leaves the input unchanged and gives independent results; a wrong name count throws.
  - **Immutability:** after `judgeDockerRequest`, the parsed request's body deep-equals a clone taken
    before the call.
  - **Response:** a 2xx reply with a full `Id` and three reserved names yields four `created`
    changes; a reply without a parsable `Id` yields only the volumes (none when no volumes).

- [x] **Step 2: Implement** the six source files and register the policy. Keep each file under
  about 250 lines, with a purpose header and the guideline's section order; data tables go after
  the exported contract.

- [x] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test` exit 0. No file under `container-create/`
  imports another route-policy module (`grep -n "route-policies" container-create/*.ts` prints nothing).

- [x] **Step 4: Format and audit.** `pnpm exec prettier --write` on created/changed files; report
  every exported declaration and every function over 40 lines with file and line; headers, section
  order; `grep -nE "\](\s)*=[^=]" container-create/*.ts` and a read-through confirm no function
  assigns into a parameter.

- [x] **Step 5: Commit.**
  ```bash
  git add src test
  git commit -m "feat: add the container create Docker route policy"
  ```
