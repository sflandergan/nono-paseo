# 10 — Field policies and shared helpers

**Objective:** The field-policy building blocks and the functions that apply field policies to a
request live in separate, plainly described modules, and no helper is copied between route-policy
modules.

**Branch:** `feature/14-docker-access`.

**Findings:** F13 (thread 4921119557), F16.

**Dependencies:** tasks 01–09. No behaviour change.

**Files:**
- split `src/runtime-security/docker-access/request-policy/docker-field-policies.ts` (260 lines)
  into `docker-field-policy-combinators.ts` and `request-fields.ts`
- split `test/runtime-security/docker-access/request-policy/docker-field-policies.test.ts` the
  same way
- modify `request-policy/agent-docker-object-checks.ts`, `request-policy/docker-route-path.ts`,
  `route-policies/container-operation-route-policies.ts`, `route-policies/network-route-policies.ts`,
  `route-policies/exec-route-policies.ts`, every importer of `docker-field-policies.ts`

## F13

The header of `docker-field-policies.ts` reads "The Docker field policy combinators and the three
walks over reviewed request fields", which the operator could not understand, and the file has
two concerns.

| New file | Owns | Header |
|---|---|---|
| `docker-field-policy-combinators.ts` | `unrestricted`, `mustBeEmpty`, `text`, `oneOf`, `nestedFields`, `listOf`, `objectKeyedBy`, and their private predicates | "Reusable Docker field policies: accept anything, require an empty value, a string, one of a list, or apply other field policies to nested objects and lists." |
| `request-fields.ts` | `collectFieldReferences`, `reviewFields`, `forwardFields` | "Applies a route's Docker field policies to a request's fields: collects the Docker objects they name, reviews them, and builds the values the daemon receives." |

`nestedFields`, `listOf`, and `objectKeyedBy` call the three functions in `request-fields.ts`;
`request-fields.ts` must not import the combinators (no cycle).

## F16

- `isAgentContainer(value, agent)` is identical in
  `container-operation-route-policies.ts:173` and `network-route-policies.ts:232`. Export one from
  `agent-docker-object-checks.ts` (it already holds the agent's ownership checks) and delete both
  copies.
- `containerReferenceInPath(request)` is copied in `container-operation-route-policies.ts:165` and
  `exec-route-policies.ts:93` (only the error text differs). Export
  `targetContainerReference(routeMatch: { readonly target: TargetDockerObject | null })` from
  `docker-route-path.ts`, with the throw "A container route's path must name a container.", and
  move `execIdInPath` there as `targetExecId` for symmetry. Delete the copies.

## Steps

- [ ] **Step 1:** Split the module and its test; update importers
  (`grep -rln "docker-field-policies" src test`). `pnpm run typecheck`, `pnpm test` exit 0.
- [ ] **Step 2:** Move the shared helpers; delete the copies.
- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0; no import cycle (read `grep -rn "^import" src/runtime-security/docker-access/request-policy`).
- [ ] **Step 4: Commit** (two commits):
  ```bash
  git commit -m "refactor: separate field policy combinators from request field review" \
    -m "One file held the reusable field policies and the functions that apply them, under a header readers could not follow."
  git commit -m "refactor: share the agent container and target object helpers" \
    -m "isAgentContainer and the path-container lookup were copied between route-policy modules."
  ```
