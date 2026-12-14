# Review round 02 — Rewrite the Docker request policy

## Review context

- **Reviewed:** PR #22 (`feature/14-docker-access`), base `bef1578` (merge-base with `main`), head
  `3779d80`, clean tree. Scope: the Docker request policy — `docker-request-policy.ts`,
  `docker-policy-decision.ts`, `allowed-fields.ts`, `owner-label.ts`, `docker-routes.ts`,
  `docker-object-resolution.ts`, `docker-response-handling.ts`, and `policy/*.ts` under
  `src/runtime-security/docker-access/`, plus their tests.
- **Trigger:** operator remark U1: "the policy part … is sloppy … it clearly misses a well shaped
  architect", then the operator's verdict "rewrite" and the review of the design in chat. Six open
  inline threads on the policy files (4906461360, 4906468602, 4906477081, 4906479980, 4906481716,
  4906487213) say the same.
- **Operator decisions taken in review:**
  - The policy layer is deleted and rewritten (D3). Value objects, `strict-json.ts`, the agent
    Docker objects, the daemon client, the lifecycle and the entrypoint are kept.
  - The Docker request policy is one **Docker route policy** per route, made of **Docker field
    policies** (names below). The policy takes the agent's objects as a snapshot value.
  - Volume create must not adopt an existing volume (D1, option a: look the name up first).
  - `/build` accepts only reviewed legacy-build query parameters (D2, option a).
  - Prettier is introduced in this round (D4).
  - Documentation feedback threads are **not** in this round (D5): ADR 0003 line 7,
    `docs/features/docker-access.md` lines 7/22/55/58, `docs/ARCHITECTURE.md` lines 14/16/17/22,
    `docs/TESTING.md` line 26 (ten threads: 4906390624, 4906405752, 4906411804, 4906416167,
    4906418158, 4906425330, 4906430796, 4906434342, 4906438709, 4906443080).
  - File organisation becomes a guideline (task 01).

## Approved findings

| ID | Finding | Feedback |
|---|---|---|
| F1 | Volume create adopts an existing volume: no name pre-check, any 2xx reply is recorded as the agent's volume (`policy/volumes.ts`, `docker-response-handling.ts`) | — |
| F2 | A route's concerns are spread over five tables (`ROUTES`, `ROUTE_RULES`, `bodyReferences`, `RESPONSE_HANDLING`, `bodyHandlingOf`); `Partial<Record<…>>` hides a missing rule | U1 |
| F3 | Policy modules import their orchestrator (type cycles) and each other (`images`/`exec` → `containers`, `containers` → `networks`/`volumes`) | U1, T4906477081 |
| F4 | Bodies are mutated in place; `withOwnerLabel` returns its mutated argument; the container create result depends on a closure that re-mutates a captured body | T4906468602 |
| F5 | Generic or misleading names: `unreviewedParameter`, `decideDaemonInfo`, `daemon-info.ts` (no purpose header), `filtersWithOwnerLabel` returns an error as a string, three denial conventions | T4906479980, T4906481716, T4906487213 |
| F6 | `containers.ts` has no discernible order and mixes six concerns | T4906461360, T4906477081 |
| F7 | Helpers copied across modules (`withSourceId`, `replaceList`, `objectField`, `stringList`, `sourceOf`, `stringField` ×4, `isAgentContainer` ×2, `reviewedBody` ×2, `labelledCreate` ×2) | U1 |
| F8 | `/build` is not default-deny: only `remote` and some `networkmode` values are refused, `version=2` and every other parameter pass | — |
| F9 | Policy tests accept wrong results: `assertRefused` ignores the denial status; allow tests assert only the outcome; loose reason patterns; named cases untested | — |
| F10 | One behaviour is proved at two layers (older-daemon version forwarding in `docker-request-policy.test.ts` and `docker-daemon-proxy.test.ts`) | — |

## Design

All tasks implement this design. Read this section before any task.

### Principle

A **Docker route policy** is the complete, self-contained rule set for one Docker API route. A
**Docker field policy** is the part of it that governs one **request field**. The pipeline runs
route policies and knows nothing about containers, networks or volumes. Every shape below is
immutable: functions return new values and never change their arguments.

### Glossary additions (task 01 commits them)

- **Docker route policy:** the rules for one Docker API route — which requests it governs, which
  request fields it accepts, how it decides, and what happens to the daemon's reply. _Avoid_: rule,
  handler.
- **Docker field policy:** the part of a Docker route policy that governs one request field: which
  Docker objects its value names, whether the agent may use them, and the value the daemon receives.
  _Avoid_: field rule, check.
- **Request field:** a named value in a Docker request: a URL query parameter or a JSON body field.

### Naming table

| Name | Role |
|---|---|
| `DockerRoute` | A reviewed Docker API endpoint: name, methods, path template |
| `DockerRoutePolicy` | The rules for one `DockerRoute` |
| `DockerFieldPolicy`, `DockerFieldPolicies` | The policy for one request field, and the map from field name to policy |
| `DockerRequestBody` | How a route's request body is handled: `none`, `stream`, or `json` with its field policies |
| `DockerObjectReferences` | The Docker object references one request uses, for the proxy to resolve |
| `MatchedRoute` | A request matched to a route policy: the policy, API version, path segments, object named in the path |
| `ParsedDockerRequest` | A request after the first stage: matched route, forward version, query, parsed body, references |
| `ReviewedDockerRequest` | A parsed request after field review, with names replaced by full IDs; the input of `decide` |
| `DockerPolicyDecision`, `Allow`, `Deny` | The outcome (glossary term) |
| `DockerRequestToForward` | What the proxy sends to the daemon after an allow: path, query, body |
| `BodyNeedingVolumeNames` | A forwarded body that still needs generated anonymous volume names |
| `DaemonResponseHandling` | What the proxy does with the daemon's reply for one route: headers, body, object changes |
| `AgentDockerObjectChange` | `{ change: "created" \| "removed", object: AgentDockerObject }` |
| `AgentDockerObjectsSnapshot` | The policy's read-only input: agent ID and sets of containers, networks and volumes |
| `ResolvedDockerObjects` | The daemon's answers for the references of one request |
| `ExecInstanceIdentity` | An exec instance as the daemon identifies it: its ID and its container's ID |
| `NetworkIdentity` | A network as the daemon identifies it: its ID and name (exists today) |
| `matchDockerRoute`, `readDockerRequest`, `judgeDockerRequest` | The three entrypoint functions |

Not used: `FieldRule`, `AllowedFieldTable`, `ReferenceSet`, `RouteKind`, `RouteRule`,
`DockerRequestReading`, `AgentDockerObjectsView`, `ReadableAgentDockerObjects`, `Context`, `Handling`.

### Types (created in task 03)

```ts
interface DockerRoute {
  readonly name: string; // "container-start": for denial messages and test titles
  readonly methods: readonly string[]; // ["GET", "HEAD"]
  readonly path: string; // "/containers/{container}/start"; {image...} spans segments
}

interface DockerRoutePolicy {
  readonly route: DockerRoute;
  readonly queryParameters: DockerFieldPolicies; // a parameter is allowed only if listed; {} allows none
  readonly requestBody: DockerRequestBody;
  readonly decide?: (
    request: ReviewedDockerRequest,
    agent: AgentDockerObjectsSnapshot,
    daemon: ResolvedDockerObjects,
  ) => DockerPolicyDecision; // omitted: allow the request as reviewed
  readonly daemonResponse?: DaemonResponseHandling; // omitted: pipe the daemon's reply unchanged
}

type DockerRequestBody =
  | { readonly kind: "none" }
  | { readonly kind: "stream" } // image load, build, archive upload: piped, never parsed
  | { readonly kind: "json"; readonly fields: DockerFieldPolicies };

interface DockerFieldPolicy {
  readonly references?: (value: unknown) => DockerObjectReferences;
  readonly review: (
    value: unknown,
    field: string,
    agent: AgentDockerObjectsSnapshot,
    daemon: ResolvedDockerObjects,
  ) => Deny | null;
  readonly forward?: (value: unknown, daemon: ResolvedDockerObjects) => unknown;
}
type DockerFieldPolicies = Readonly<Record<string, DockerFieldPolicy>>;

interface DockerObjectReferences {
  readonly containers: readonly ContainerReference[]; // each must exist, else not found
  readonly networks: readonly NetworkReference[]; // each must exist, else not found
  readonly execInstances: readonly ExecId[]; // each must exist, else not found
  readonly volumeNames: readonly VolumeName[]; // looked up; absence is not an error
}

interface ResolvedDockerObjects {
  containerId(reference: ContainerReference): ContainerId | null;
  network(reference: NetworkReference): NetworkIdentity | null;
  execInstance(execId: ExecId): ExecInstanceIdentity | null;
  volumeExists(name: VolumeName): boolean;
}

interface DaemonResponseHandling {
  readonly headers?: (headers: IncomingHttpHeaders, context: DaemonResponseContext) => OutgoingHttpHeaders;
  readonly body?: (daemonBody: unknown, agent: AgentDockerObjectsSnapshot, context: DaemonResponseContext) => unknown;
  readonly changes?: (daemonBody: unknown, context: DaemonResponseContext) => readonly AgentDockerObjectChange[];
}
interface DaemonResponseContext {
  readonly request: ParsedDockerRequest;
  readonly resolved: ResolvedDockerObjects;
  readonly daemonApiVersion: DockerApiVersion;
  readonly reservedVolumeNames: readonly VolumeName[]; // names the proxy reserved for this request
}
```

`body` shapes any reply; `changes` runs only after a 2xx reply. A route with `body` or `changes` has
its whole reply buffered; every other reply is piped.

### Pipeline

```text
matchDockerRoute(method, pathname)            → MatchedRoute | Deny      pure
  splits the path (percent-decoded; a segment that decodes to / \ NUL . .. is refused), refuses an API
  version newer than the reviewed one, matches a route policy. No match: deny (default deny).

readDockerRequest(matched, { query, bodyText, daemonApiVersion })
                                              → ParsedDockerRequest | Deny   pure
  1. every query parameter must be listed in queryParameters, else deny forbidden
  2. a json body: ≤ 1 MiB, strict JSON (parseStrictJson), a JSON object, else deny malformed
  3. references = the object named in the path + every field policy's `references`

  (the proxy resolves the references with the daemon — I/O, outside the policy)

judgeDockerRequest(parsed, agent, resolved)   → DockerPolicyDecision      pure
  1. a reference the daemon does not know → deny not-found (containers, networks, exec instances)
  2. review every request field: an unlisted field is denied (naming the reviewed spelling when it
     differs only by case); each listed field's `review` runs
  3. build a new request: path/query/body with every value passed through its `forward`
  4. `decide(reviewed, agent, resolved)` when the route policy has one, else allow as reviewed
```

The proxy calls `matchDockerRoute` before it reads the body (it needs `requestBody.kind`), then
`readDockerRequest`, then resolves, then `judgeDockerRequest`. If the decision's body is a
`BodyNeedingVolumeNames`, the proxy reserves that many names from the aggregate and completes it.
After the daemon replies it runs `daemonResponse` and applies `changes` to the aggregate.

### Files (`src/runtime-security/docker-access/request-policy/`)

| File | Owns | Imports |
|---|---|---|
| `docker-request-policy.ts` | `matchDockerRoute`, `readDockerRequest`, `judgeDockerRequest` — the pipeline only | everything below |
| `docker-route-policy.ts` | `DockerRoute`, `DockerRoutePolicy`, `DockerRequestBody`, `DaemonResponseHandling`, `DaemonResponseContext`, `AgentDockerObjectChange`, `MatchedRoute`, `ParsedDockerRequest`, `ReviewedDockerRequest` — types only | value objects, the files marked leaf |
| `docker-field-policy.ts` | `DockerFieldPolicy`, `DockerFieldPolicies` — types only | `docker-policy-decision.ts`, `docker-object-references.ts` |
| `docker-field-policies.ts` | combinators `unrestricted`, `mustBeEmpty`, `text`, `oneOf`, `nestedFields`, `listOf`, `objectKeyedBy`; the walks `collectFieldReferences`, `reviewFields`, `forwardFields` | `docker-field-policy.ts` |
| `docker-object-references.ts` | `DockerObjectReferences`, `noDockerObjectReferences`, `mergeDockerObjectReferences` | value objects |
| `docker-policy-decision.ts` | `DockerPolicyDecision`, `Allow`, `Deny`, `DockerRequestToForward`, `BodyNeedingVolumeNames`, `allow`, `deny` | value objects |
| `docker-path.ts` | path splitting and path template matching | `docker-api-version.ts`, value objects |
| `resolved-docker-objects.ts` | `ResolvedDockerObjects`, `NetworkIdentity`, `ExecInstanceIdentity` | value objects |
| `docker-network-modes.ts` | the `bridge`, `none`, `host` and daemon-default network names and predicates | none |
| `docker-namespace-modes.ts` | the `container:<reference>` namespace mode prefix and parser | value objects |
| `agent-docker-object-checks.ts` | `denyUnlessAgentContainer`, `denyUnlessAgentNetwork`, `denyUnlessAgentOrSharedNetwork`, `denyUnlessAgentVolume`, `denyUnlessExecInAgentContainer` | `docker-network-modes.ts`, decision, snapshot |
| `owner-label.ts` | `OWNER_LABEL`, `clientLabels` (a field policy), `withOwnerLabel` (returns a new body) | decision, field policy |
| `docker-route-policies.ts` | the registry: one array of every route policy | `route-policies/*` |
| `route-policies/{daemon,image,volume,network,exec,container-operation}-route-policies.ts` | the route policies of one Docker object kind | leaf modules only |
| `route-policies/container-create/*.ts` | the container create policy and its field policies | leaf modules only |

**Dependency rules.** Value objects (`docker-object-id.ts`, `docker-object-reference.ts`,
`volume-name.ts`, `docker-api-version.ts`, `strict-json.ts`, `agent-id.ts`) → leaf modules → route
policies → `docker-route-policies.ts` → `docker-request-policy.ts` → the proxy. A route-policy
module never imports another route-policy module. Nothing imports `docker-request-policy.ts` except
the proxy and tests. No import cycles, including type-only ones.

**Rules every task follows.**

- Bodies, queries and arrays are never mutated. A rebuilt object whose keys come from the client is
  created with `Object.create(null)`, so keys such as `__proto__` stay plain data. A field lookup in
  a `DockerFieldPolicies` uses `Object.hasOwn`.
- A check returns `Deny | null`. There is no other denial convention.
- Field policies tolerate any JSON shape in `references` and `forward` (return no references / the
  value unchanged) and deny a wrong shape in `review`.
- Denial statuses: `forbidden` (403), `malformed` (400), `not-found` (404). Keep the old reason
  strings wherever the old code has one; the proxy and integration tests assert some of them.
- Every new file starts with a header comment stating its purpose; order inside a file follows the
  guideline added in task 01; no policy file exceeds about 250 lines (container create splits).
- Port rule content (the reviewed field lists, rejected values) from the old modules by constant name.
  The old modules stay readable until task 08 deletes them.

### Tests

New tests live in `test/runtime-security/docker-access/request-policy/`, one file per source file.
Titles start with the route name in brackets, then the situation and the behaviour:
`[volume-create] a name the daemon already knows is refused`. An allow case asserts the forwarded
path, query and body. A deny case asserts the status and the reason. Test state is isolated per test.

## Fix strategy

Build the new policy beside the old one in `request-policy/` so the tree stays green at every task,
cut the proxy over in task 08, and delete the old files in the same task. Tooling and guideline
changes come first so every new file follows them from its first line. Each route-policy task
writes its tests first, from the old tests plus the cases listed in the task.

## Tasks

| # | Task | Objective | Primary files | Verification | Link |
|---|---|---|---|---|---|
| 01 | Guidelines and glossary | File organisation is a guideline; the new terms are in the glossary | `docs/CODING_GUIDELINES.md`, `docs/contexts/runtime-security/CONTEXT.md` | none (docs) | [tasks/01-guidelines-and-glossary.md](tasks/01-guidelines-and-glossary.md) |
| 02 | Formatter | Prettier owns layout and is part of the gate | `package.json`, `.prettierrc.json`, `.prettierignore`, `docs/TESTING.md`, `AGENTS.md` | `format:check` on a sample, typecheck | [tasks/02-formatter.md](tasks/02-formatter.md) |
| 03 | Request policy foundation | Types, entrypoint, path matching, field-policy combinators, leaf modules and the snapshot exist and are tested with fake route policies | `request-policy/*.ts` (not `route-policies/`), `agent-docker-objects.ts`, `package.json` test script | typecheck, test | [tasks/03-request-policy-foundation.md](tasks/03-request-policy-foundation.md) |
| 04 | Daemon and image route policies | Ping, version, info, events and the image routes, with the reviewed build parameters | `route-policies/daemon-*`, `route-policies/image-*` | typecheck, test | [tasks/04-daemon-and-image-route-policies.md](tasks/04-daemon-and-image-route-policies.md) |
| 05 | Volume and network route policies | Volume and network routes; an existing volume name is never adopted (F1) | `route-policies/volume-*`, `route-policies/network-*` | typecheck, test | [tasks/05-volume-and-network-route-policies.md](tasks/05-volume-and-network-route-policies.md) |
| 06 | Exec, container operation and container list policies | Every container route except create, and the exec routes | `route-policies/exec-*`, `route-policies/container-operation-*` | typecheck, test | [tasks/06-exec-and-container-operation-route-policies.md](tasks/06-exec-and-container-operation-route-policies.md) |
| 07 | Container create policy | The container create policy as field policies | `route-policies/container-create/*` | typecheck, test | [tasks/07-container-create-policy.md](tasks/07-container-create-policy.md) |
| 08 | Proxy cutover | The proxy uses the new entrypoint; the old policy files and tests are deleted | `docker-daemon-proxy.ts`, `docker-object-resolution.ts`, old policy files, `docker-route-policies.ts` | typecheck, test, build, integration | [tasks/08-proxy-cutover.md](tasks/08-proxy-cutover.md) |
| 09 | Reformat, full gate and audit | Remaining files are formatted; the full gate and the changed-code audit pass | `src/**/*.ts`, `test/**/*.ts` | full gate | [tasks/09-reformat-gate-and-audit.md](tasks/09-reformat-gate-and-audit.md) |

## Finding and feedback mapping

| Item | Resolution |
|---|---|
| F1 | Task 05 (`unusedVolumeName`, `volumeExists`, tests) |
| F2, U1 | Tasks 03 (route policy type, registry), 04–07 (one definition per route), 08 (response table removed) |
| F3 | Task 03 (leaf modules, dependency rules), enforced by the audit in task 09 |
| F4, T4906468602 | Tasks 03 (immutability rule, `withOwnerLabel`), 07 (container create), 05 |
| F5, T4906479980, T4906481716, T4906487213 | Tasks 03 (names), 04 (`events` policy with a purpose header, no `decideDaemonInfo`) |
| F6, T4906461360, T4906477081 | Tasks 01 (guideline), 07 (container create split by concern), 09 (audit) |
| F7 | Task 03 (shared leaf modules), tasks 05–07 use them |
| F8 | Task 04 (reviewed build parameters) |
| F9 | Tasks 03–07 (assertion rules in each task's tests) |
| F10 | Task 08 (the duplicate proxy-layer test is deleted) |
| Formatter (D4) | Tasks 02, 09 |
| Docs threads (ten, listed above) | Not in this round (D5, operator decision): a separate docs task. Until then, `docs/features/docker-access.md` and `docs/ARCHITECTURE.md` still name the old policy files |

## Unverified and risks

- The reviewed query-parameter lists for image and container routes come from the Docker Engine
  API reference as remembered, not from a check. Each task that writes a list must first run the
  Docker CLI 29 capture in `test/runtime-security/docker-access/docker-cli-requests.test.ts` and add
  only parameters a real client sends.
- Docker's reply to a duplicate `POST /volumes/create` is unverified; F1's fix does not depend on
  it, because it denies before forwarding.
- The effect of `version=2` on `/build` is unverified; denying it is the safe choice.
- Prettier's formatting of the existing TypeScript is unverified until task 02 runs it.

## Verification baseline

Per `docs/TESTING.md`: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check` (from task 02),
`pnpm build`, `pnpm test:integration`. Tasks 03–07 run typecheck and test; task 08 adds build and
the integration suite (it cuts the proxy over); task 09 runs the full gate. Task 01 is
documentation-only. `format:check` fails between task 02 and task 09 because the repository is
formatted only in task 09; until then each task formats just the files it creates or changes.
