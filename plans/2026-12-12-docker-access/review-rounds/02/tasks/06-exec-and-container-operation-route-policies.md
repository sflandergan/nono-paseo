# 06 — Exec, container operation and container list policies

**Objective:** Every container route except create, and every exec route, has a Docker route policy with a reviewed parameter list.

**Branch:** `feature/14-docker-access`.

**Findings:** F2, F7, F9, F5 (the exec check is named for the rule it enforces).

**Dependencies:** tasks 03, 05. **Required context:** `plan.md` "Design".

**Files (new):**
- `src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/exec-route-policies.ts`
- `src/runtime-security/docker-access/request-policy/resource-limit-fields.ts` — shared leaf: the reviewed resource-limit fields (used here by `container-update` and by container create in task 07)
- `test/runtime-security/docker-access/request-policy/{container-operation,exec}-route-policies.test.ts`

**Files (modify):** `request-policy/docker-route-policies.ts` (add both arrays).

**Read first (rule content to port):** `policy/containers.ts` (`RESOURCE_LIMIT_FIELDS`,
`CONTAINER_UPDATE_FIELDS`, `decideContainerOperation`, `decideContainerUpdate`,
`filterContainerList`, `VISIBLE_FIELDS_OF_OTHER_CONTAINERS`), `policy/exec-instances.ts`
(`EXEC_CREATE_FIELDS`, `EXEC_START_FIELDS`), `test/.../policy-containers.test.ts` (operation, list,
update cases), `policy-exec-instances.test.ts`, `docker-daemon-proxy.test.ts` (the upgrade/attach
cases show which routes are hijacked).

## Route policies

`resource-limit-fields.ts` exports `resourceLimitFields: DockerFieldPolicies` ported from
`RESOURCE_LIMIT_FIELDS` (`CgroupParent`, `Devices`, `DeviceCgroupRules`, `DeviceRequests`
`mustBeEmpty`; every other listed limit `unrestricted`).

Container operations (`container-operation-route-policies.ts`; header: "Route policies for
operations on one container and for the container list"). One local factory
`containerOperationPolicy(name, methods, pathSuffix, queryParameterNames, requestBody?)` builds a
policy whose `decide` is `denyUnlessAgentContainer(objectInPath)`; `queryParameterNames` become
`unrestricted` field policies. Routes:

| Route name | Methods | Path | Query parameters | Body |
|---|---|---|---|---|
| `container-inspect` | GET | `/containers/{container}/json` | `size` | none |
| `container-logs` | GET | `/containers/{container}/logs` | `follow`, `stdout`, `stderr`, `since`, `until`, `timestamps`, `tail` | none |
| `container-top` | GET | `/containers/{container}/top` | `ps_args` | none |
| `container-stats` | GET | `/containers/{container}/stats` | `stream`, `one-shot` | none |
| `container-changes` | GET | `/containers/{container}/changes` | none | none |
| `container-archive-read` | GET, HEAD | `/containers/{container}/archive` | `path` | none |
| `container-archive-upload` | PUT | `/containers/{container}/archive` | `path`, `noOverwriteDirCheck`, `copyUIDGID` | stream |
| `container-start` | POST | `/containers/{container}/start` | `detachKeys` | none |
| `container-stop` | POST | `/containers/{container}/stop` | `signal`, `t` | none |
| `container-restart` | POST | `/containers/{container}/restart` | `signal`, `t` | none |
| `container-kill` | POST | `/containers/{container}/kill` | `signal` | none |
| `container-pause` | POST | `/containers/{container}/pause` | none | none |
| `container-unpause` | POST | `/containers/{container}/unpause` | none | none |
| `container-wait` | POST | `/containers/{container}/wait` | `condition` | none |
| `container-attach` | POST | `/containers/{container}/attach` | `detachKeys`, `logs`, `stream`, `stdin`, `stdout`, `stderr` | none |
| `container-resize` | POST | `/containers/{container}/resize` | `h`, `w` | none |
| `container-rename` | POST | `/containers/{container}/rename` | `name` | none |
| `container-remove` | DELETE | `/containers/{container}` | `v`, `force`, `link` | none; `changes`: `removed` container (the path container's resolved ID) |
| `container-update` | POST | `/containers/{container}/update` | none | json: `resourceLimitFields` plus `RestartPolicy` `unrestricted`; `decide`: `denyUnlessAgentContainer` first, then allow |
| `container-list` | GET | `/containers/json` | `all`, `limit`, `size`, `filters` | none; `body`: the agent's rows whole, every other row reduced to `Id`, `Names`, `Image`, `State`, `Status`, `Ports` (only those present), a non-object row becomes `{}`, a non-array body is unchanged |

Exec routes (`exec-route-policies.ts`; header: "Route policies for exec instances"):

| Route name | Methods | Path | Query | Body | decide |
|---|---|---|---|---|---|
| `exec-create` | POST | `/containers/{container}/exec` | none | json: `AttachStdin`, `AttachStdout`, `AttachStderr`, `ConsoleSize`, `DetachKeys`, `Tty`, `Env`, `Cmd`, `User`, `WorkingDir` `unrestricted`; `Privileged` `mustBeEmpty` | `denyUnlessAgentContainer` |
| `exec-start` | POST | `/exec/{exec}/start` | none | json: `Detach`, `Tty`, `ConsoleSize` `unrestricted` | `denyUnlessExecInAgentContainer` |
| `exec-resize` | POST | `/exec/{exec}/resize` | `h`, `w` | none | `denyUnlessExecInAgentContainer` |
| `exec-inspect` | GET | `/exec/{exec}/json` | none | none | `denyUnlessExecInAgentContainer` |

An exec instance belongs to whoever owns its container (glossary): the check goes through
`daemon.execInstance(id)?.containerId`.

**Parameter lists need a check, not a guess.** They come from the Docker Engine API reference as
remembered. Run the Docker CLI 29 cases in `docker-cli-requests.test.ts` and read
`test/integration/scenarios/docker-access.ts`; add any parameter a real client sends to a route it
uses (with a test), and list additions in the task report. Do not add parameters on a guess.

## Steps

- [x] **Step 1: Failing tests first** (titles start with the route name in brackets; allow cases
  assert forwarded path, query and body; deny cases assert status and exact reason). Run
  `node --test test/runtime-security/docker-access/request-policy/{container-operation,exec}-route-policies.test.ts` — fail.
  - For every container operation: the agent's container by **name, short ID and full ID** is
    forwarded by full ID with its parameters unchanged; another container is denied
    `container "<ref>" does not belong to this agent` (forbidden); a name the daemon now resolves to
    another container is denied; an unknown container is not-found; an unlisted query parameter is
    denied `unreviewed parameter "x" is not allowed`. Write these as one table over all operation
    routes, not as 18 copied tests.
  - `[container-remove]`: `v`, `force`, `link` forwarded; a `removed` change names the resolved ID.
  - `[container-update]`: limits and `RestartPolicy` forwarded; `CgroupParent`, `Devices` non-empty
    denied; an unreviewed field denied; a missing body denied malformed `a container update needs a
    JSON body`.
  - `[container-archive-upload]`: stream body kind; another agent's container denied.
  - `[container-list]`: agent rows whole, other rows reduced to the visible fields (assert the keys
    of every row), a non-object row, a non-array body.
  - Exec: `[exec-create]` in the agent's container allowed with `Privileged: true` denied and
    another container denied; `[exec-start]`, `[exec-resize]`, `[exec-inspect]` allowed when the
    daemon reports the exec in the agent's container, forbidden when in another container
    (`exec instance <id> runs in a container that does not belong to this agent`), not-found when the
    daemon does not know it (`no such exec instance: <id>`); a malformed exec ID is denied malformed
    before any daemon call.

- [x] **Step 2: Implement** the leaf, both route-policy files and register them.

- [x] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test` exit 0.

- [x] **Step 4: Format and audit.** `pnpm exec prettier --write` on created/changed files; report
  every exported declaration and any function over 40 lines; headers and section order; no argument
  mutated.

- [x] **Step 5: Commit.**
  ```bash
  git add src test
  git commit -m "feat: add Docker route policies for exec instances and container operations"
  ```
