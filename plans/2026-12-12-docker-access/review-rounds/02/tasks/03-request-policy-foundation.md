# 03 — Request policy foundation

**Objective:** The types, the three entrypoint functions, path matching, the field-policy combinators and walks, and the leaf modules exist under `request-policy/` and are proven with fake route policies, before any real route is written.

**Branch:** `feature/14-docker-access`.

**Findings:** F2, F3, F4, F5, F7, F9; feedback T4906468602, T4906479980.

**Dependencies:** tasks 01, 02. **Required context:** read `plan.md` ("Design") first; it holds every
type and the file table. Create the types exactly as written there.

**Files (all new, under `src/runtime-security/docker-access/request-policy/`):**
`docker-request-policy.ts`, `docker-route-policy.ts`, `docker-field-policy.ts`,
`docker-field-policies.ts`, `docker-object-references.ts`, `docker-policy-decision.ts`,
`docker-path.ts`, `resolved-docker-objects.ts`, `docker-network-modes.ts`,
`docker-namespace-modes.ts`, `agent-docker-object-checks.ts`, `owner-label.ts`,
`docker-route-policies.ts` (an empty registry for now: `export const dockerRoutePolicies: readonly DockerRoutePolicy[] = [];`).

**Files (modify):**
- `src/runtime-security/docker-access/agent-docker-objects.ts`: add `AgentDockerObjectsSnapshot` and `snapshot()` (see Step 2).
- `package.json`: add `test/runtime-security/docker-access/request-policy/*.test.ts` to the `test` script glob. A subdirectory is **not** matched by the existing `test/runtime-security/docker-access/*.test.ts`.

**Files (tests, new, under `test/runtime-security/docker-access/request-policy/`):**
`request-policy-test-support.ts`, `docker-path.test.ts`, `docker-field-policies.test.ts`,
`docker-request-policy.test.ts`, `agent-docker-object-checks.test.ts`, `owner-label.test.ts`.

**Do not touch** the old modules in `src/runtime-security/docker-access/` or their tests; they keep
working until task 08. Port rule content and reason strings from them (read them first):
`docker-routes.ts` (path splitting, decoding, version handling), `docker-request-policy.ts`
(`readDockerRequest`, `parseStrictJsonBody`, `MAX_STRICT_JSON_BODY_BYTES`), `allowed-fields.ts`
(`checkAllowedFields`, `unreviewedFieldReason`, `anyValue`, `mustBeEmpty`, `stringValue`, `oneOf`,
`objectWith`, `listOf`), `owner-label.ts`, `policy/networks.ts` (network name predicates),
`policy/containers.ts` (`CONTAINER_MODE_PREFIX`, `containerOwnershipDenial`).

## Design details

- **`docker-path.ts`.** `splitDockerPath(pathname)` returns `{ version: DockerApiVersion | null, segments }` or `{ denial }`, with the old rules (a leading `/vX.Y` is the version; each segment percent-decoded once; a segment decoding to `/`, `\`, NUL, `.` or `..` is refused with the old message `path segment "<raw>" is not allowed`). `matchPathTemplate(template, segments)` supports `{container}`, `{network}`, `{volume}`, `{exec}` (one segment, which becomes the object named in the path: a `ContainerReference`, `NetworkReference`, a volume name string, an `ExecId`; a value that fails its parser is a denial `"<kind> reference \"<v>\" is malformed"` / `exec ID "<v>" is malformed`, status malformed) and `{image...}` (one or more segments, never the object named in the path).
- **`docker-request-policy.ts`.** Implement the pipeline from `plan.md` exactly. `matchDockerRoute`
  denies an unmatched request with `<METHOD> /<segments> is not allowed for sandboxed agents`
  (forbidden) and an API version newer than the reviewed one with `Docker API version <v> is newer
  than the reviewed version 1.56` (forbidden, built from `REVIEWED_DOCKER_API_VERSION`). The forward
  version is the request's version, or the older of the reviewed version and `daemonApiVersion` when
  the request has none. The forwarded path is `/v<version>/<segments, each encodeURIComponent'd>`
  with the segment of an object named in the path replaced by its full ID (`containerId` /
  `network(...).id`; a volume or exec segment is kept). A route policy's registry is injected:
  `createDockerRequestPolicy(policies)` returns `{ matchDockerRoute, readDockerRequest, judgeDockerRequest }`
  so tests pass fake policies; the module also exports those three bound to `dockerRoutePolicies`.
  If two policies could match one request, `createDockerRequestPolicy` throws at construction
  (compare method + path templates segment by segment, treating a placeholder as a wildcard).
- **`docker-field-policies.ts`.** Combinators return a `DockerFieldPolicy`. `unrestricted`
  accepts any value. `mustBeEmpty` accepts an absent value, `null`, `false`, `""`, `[]`, `{}` and
  denies anything else with `<field> must be empty for sandboxed agents`. `text` accepts an absent
  value or a string, else `<field> must be a string`. `oneOf([...])` accepts an absent value or one
  of the listed strings, else `<field> must be one of "a", "b"`. `nestedFields(policies)` accepts an
  absent value or an object whose fields all pass, else `<field> must be an object`; `listOf(policy)`
  accepts an absent value or a list whose entries pass, else `<field> must be a list`;
  `objectKeyedBy(keyPolicy, valuePolicy)` applies `keyPolicy` to each key (as a string) and
  `valuePolicy` to each value. `collectFieldReferences`, `reviewFields` and `forwardFields` walk a
  `DockerFieldPolicies` over a value (query values are strings; a repeated query parameter has each
  value reviewed and forwarded separately and keeps its order). `reviewFields` denies a field with no
  policy: `unreviewed field "<f>" in <label> is not allowed`, or `<label> field "<f>" has the wrong
  case; the Docker API field is "<reviewed>"` when it differs only by case; a **query** parameter
  without a policy is denied `unreviewed parameter "<name>" is not allowed`. `forwardFields` returns
  new objects (`Object.create(null)` for client-keyed maps) and never mutates its input.
- **`owner-label.ts`.** `OWNER_LABEL = "nono-paseo.agent"`; `clientLabels` is a `DockerFieldPolicy`
  with the old behaviour (`<field> must be an object`, `label "<key>" is reserved for nono-paseo`,
  `label values must be strings`); `withOwnerLabel(body, agentId)` returns a **new** body whose
  `Labels` is the client's labels plus the owner label (the owner label wins).
- **`agent-docker-object-checks.ts`.** Each function takes the object named in the path or a value
  plus the agent snapshot and daemon answers and returns `Deny | null`. Reasons: `container "<ref>"
  does not belong to this agent`, `network "<ref>" does not belong to this agent`, `volume "<name>"
  does not belong to this agent` (all forbidden); `denyUnlessExecInAgentContainer`: not-found `no such
  exec instance: <id>` when `execInstance` is `null`, forbidden `exec instance <id> runs in a
  container that does not belong to this agent`. `denyUnlessAgentOrSharedNetwork` also accepts the
  default Docker bridge network and `none` (by the daemon-reported name).
- **`docker-network-modes.ts` / `docker-namespace-modes.ts`.** One definition of `bridge`, `none`,
  `host`, `""`/`default` and of `container:`; the predicates and the parser of a `container:<ref>`
  mode. Nothing else in the new code spells these literals.
- **Snapshot.** `AgentDockerObjectsSnapshot = { readonly agentId: AgentId; readonly containers:
  ReadonlySet<ContainerId>; readonly networks: ReadonlySet<NetworkId>; readonly volumes:
  ReadonlySet<VolumeName> }`; `AgentDockerObjects.snapshot()` returns a fresh copy. Add tests in
  `test/runtime-security/docker-access/agent-docker-objects.test.ts` ("a snapshot does not change
  when the agent's objects change afterwards").

## Steps

- [x] **Step 1: Failing tests first.** Create `request-policy-test-support.ts` (fixtures: container,
  network, exec IDs; `snapshot()` builder with overrides; a fake `ResolvedDockerObjects` from lookup
  tables incl. `volumeExists`; `fakePolicy(...)` helpers; `assertAllowsForwarding(decision, { path,
  query?, body? })` asserting the forwarded path, query string and parsed body; `assertDenies(decision,
  { status, reason })` asserting the status and the reason string — a string is compared exactly, a
  `RegExp` is matched). Then write the tests below against **fake route policies defined in the
  test**, plus the leaf-module tests. Run
  `node --test test/runtime-security/docker-access/request-policy/*.test.ts` — they fail
  (modules do not exist).

  Pipeline tests (`docker-request-policy.test.ts`; titles start `[pipeline]`):
  - an unmatched path/method is denied forbidden with the exact message;
  - a request at a newer API version than reviewed is denied; an unversioned request forwards at the
    older of reviewed and daemon version; a versioned request at or below the reviewed version keeps
    its version (the same three cases as the old `docker-request-policy.test.ts`);
  - a segment decoding to `/`, `\`, NUL, `.`, `..` is denied (encoded forms `%2F`, `%5C`, `%00`, `%2E`, `%2E%2E`);
  - an unlisted query parameter is denied forbidden; a repeated listed parameter forwards every value in order;
  - a json body over 1 MiB, non-JSON, a non-object, and a repeated key are each denied malformed;
  - a reference the daemon does not know is denied not-found (container, network, exec instance), and
    the policy's `decide` is not called;
  - an unlisted body field is denied forbidden, and the case-variant reason names the reviewed spelling;
  - a field policy's `review` denial is returned as is; a `forward` replaces the value in a **new**
    body and the parsed request's body is unchanged afterwards (deep-equal to a clone taken before);
  - an object named in the path is forwarded by its full ID; a volume segment is kept;
  - a client-keyed map with the key `__proto__` is forwarded as data and never reaches `Object.prototype`;
  - a route without `decide` allows the reviewed request; one with `decide` receives the reviewed
    request and the snapshot;
  - `createDockerRequestPolicy` throws for two policies that can match one request.

  Leaf tests: path splitting and templates; every combinator (accept/deny/forward, absent value,
  wrong type); `withOwnerLabel` returns a new body and replaces a client-supplied owner label's
  position without mutating the input; each `denyUnless…` check (allow, forbidden, not-found);
  `snapshot()` isolation.

- [x] **Step 2: Implement** the files above. Ordering inside each file follows
  `docs/CODING_GUIDELINES.md` "File organisation"; every file starts with a purpose header.

- [x] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test` exit 0 (the new glob is in the script).
  `grep -rn "request-policy" src --include=*.ts -l` shows the new files only; no old module imports
  anything from `request-policy/` yet.

- [x] **Step 4: Format and audit.** `pnpm exec prettier --write` on every file this task created or
  changed. For each new exported declaration and each function body over 40 lines, record the file
  and line in the task report with the correction or exception. Check each new file for: a header,
  the section order, no parameter mutation, no import cycle
  (`grep -n "^import" request-policy/*.ts` against the dependency rules in `plan.md`).

- [x] **Step 5: Commit.**
  ```bash
  git add src test package.json
  git commit -m "feat: add the Docker request policy foundation"
  ```
