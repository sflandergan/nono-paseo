# 04 — Policy decision discriminant and Docker request name

**Objective:** Each union says what it is: a Docker policy decision carries `decision`, a denial
is recognised with `isDeny`, a route path match carries `kind`, and the first policy stage
returns a `DockerRequest`.

**Branch:** `feature/14-docker-access`.

**Findings:** F3, F4 (low). Threads 4935541418, 4937350041, 4937372357, 4935551904.

**Dependencies:** task 03. Behaviour-preserving: the full unit suite stays green.

**Files (modify):**
- `src/runtime-security/docker-access/request-policy/docker-policy-decision.ts`
- `src/runtime-security/docker-access/request-policy/docker-route-path.ts`
- `src/runtime-security/docker-access/request-policy/docker-route-policy.ts`
- `src/runtime-security/docker-access/request-policy/docker-request-policy.ts`
- `src/runtime-security/docker-access/request-policy/route-policies/daemon-route-policies.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/docker-request-decision.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts`
- `src/runtime-security/docker-access/docker-daemon-proxy/upgrade-request-relay.ts`
- every file found by the greps in Step 1 (sources and tests)

## The problem

`outcome` names three different things:
- `Allow.outcome: "allow"` / `Deny.outcome: "deny"` (`docker-policy-decision.ts:30,36`);
- `DockerRoutePathMatch.outcome: "match" | "malformed" | "none"` (`docker-route-path.ts:33-38`);
- proxy locals holding `ForwardedDockerRequest | ProxyErrorReply`
  (`http-request-relay.ts:48`, `upgrade-request-relay.ts:47`).

And `"outcome" in x` is used to mean "x is a denial" (`docker-request-decision.ts:58`,
`http-request-relay.ts:41`, `upgrade-request-relay.ts:41`, `docker-request-policy.ts:134`,
`daemon-route-policies.ts:18,70`, and the test helpers), so a reader sees "anything with an
outcome is denied". Separately, `ParsedDockerRequest` and the local `parsed` name a processing step
instead of the thing: the matched, read Docker request.

## Design

- `docker-policy-decision.ts`: rename the field to `decision` (`Allow.decision: "allow"`,
  `Deny.decision: "deny"`). Export `isDeny(value: object): value is Deny` (true when `value` has
  `decision === "deny"`), documented as the check every stage result uses for a denial. Keep the
  glossary type name `DockerPolicyDecision`.
- Replace every `"outcome" in x` with `isDeny(x)` and every `.outcome === "allow"`/`!== "allow"`
  with `.decision` comparisons (or `isDeny`).
- `docker-route-path.ts`: `DockerRoutePathMatch` uses `kind: "matched" | "malformed" |
  "unmatched"`; update `docker-request-policy.ts:107-108` and the tests.
- Proxy locals: `const outcome = await decideRequest(…)` becomes `const forwardOrError = …` in
  both relays.
- `ParsedDockerRequest` → `DockerRequest` (type, imports, JSDoc "A request after the first policy
  stage" stays accurate); locals named `parsed` that hold one → `request` (or a more specific name
  if `request` is taken in scope, e.g. `dockerRequest`). The `parsedBody` local in
  `readRequestIn` becomes `bodyRead`.
- Do not touch `strict-json.ts`'s unrelated local `outcome`.

## Steps

- [ ] **Step 1: Inventory.** `grep -rn "outcome" src test --include=*.ts` and
  `grep -rn "ParsedDockerRequest\|\bparsed\b" src test --include=*.ts`; every hit except
  `strict-json.ts` is in scope.
- [ ] **Step 2: Rename** per the design. Add one test to `docker-request-policy.test.ts`, in its
  existing `[pipeline]` title style: "[pipeline] isDeny is true for a denial and false for an
  allow and a Docker request", asserting all three cases.
- [ ] **Step 3: Verify.** `grep -rn "\"outcome\" in" src test` prints nothing.
  `pnpm run typecheck`, `pnpm test`, `pnpm run format`, `pnpm run format:check` all exit 0.
- [ ] **Step 4: Commit.**
  ```bash
  git add src test
  git commit -m "refactor: name the policy decision and route match discriminants" \
    -m "outcome meant three different things and its mere presence was used as the denial check; decision, isDeny, and kind now say what each value is, and DockerRequest names the request instead of a parsing step."
  ```
