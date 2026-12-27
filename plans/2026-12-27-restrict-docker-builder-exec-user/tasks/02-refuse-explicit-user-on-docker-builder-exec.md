# Task 02: Refuse an explicit User on an exec into the Docker builder

**Objective:** An exec-create whose target is the agent's Docker builder is refused with a forbidden decision and a user-directed message when its `User` is a non-empty string, while an empty or absent `User` and execs into the agent's other containers stay allowed.

**Depends on:** Task 01 (`AgentDockerObjectsSnapshot.dockerBuilder`)

**Files:**
- Modify: `src/runtime-security/docker-access/request-policy/route-policies/exec-route-policies.ts` — adds the Docker builder check to `decideExecCreate` and the private `hasExplicitUser` predicate
- Modify: `test/runtime-security/docker-access/request-policy/request-policy-test-support.ts` — lets `requestPolicyFor`'s `decide` judge with a chosen agent snapshot
- Test: `test/runtime-security/docker-access/request-policy/exec-route-policies.test.ts`
- Test: `test/integration/scenarios/docker-builds.ts`

**Declarations:**

```ts
// src/runtime-security/docker-access/request-policy/route-policies/exec-route-policies.ts
const DOCKER_BUILDER_EXEC_USER_REASON =
  "User must be empty when exec'ing into the Docker builder, which runs only as its default user; omit docker exec's --user/-u flag";

function decideExecCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision;

function hasExplicitUser(body: Readonly<Record<string, unknown>> | null): boolean;

// test/runtime-security/docker-access/request-policy/request-policy-test-support.ts
export interface DecideOptions extends RequestOptions {
  readonly daemonApiVersion?: DockerApiVersion;
  /** The agent's Docker objects used to judge the request; defaults to the fixture snapshot. */
  readonly agent?: AgentDockerObjectsSnapshot;
}

// from Task 01, in src/runtime-security/docker-access/agent-docker-objects.ts
export interface AgentDockerObjectsSnapshot {
  readonly dockerBuilder: ContainerId | null;
}
```

**Flow:**

```text
POST /containers/{container}/exec
└─► decideExecCreate(request, agent, dockerObjects) → DockerPolicyDecision (modified)
    ├─► denyUnlessAgentContainer(target, agent, dockerObjects) → Deny | null
    ├─► dockerObjects.containerId(target) → ContainerId | null
    └─► hasExplicitUser(request.body) → boolean (new)
```

1. `decideExecCreate`: resolves the target container reference with `targetContainerReference` and runs the existing `denyUnlessAgentContainer` check first; on a denial, returns it unchanged.
2. `decideExecCreate`: resolves the target reference to its full container ID through `dockerObjects.containerId` and compares that ID with `agent.dockerBuilder`; ownership and the builder decision are judged by full ID only.
3. `hasExplicitUser`: returns `true` only when the reviewed body has a `User` field whose value is a non-empty string; it does not parse the value, so `0`, `root`, `0:0`, and `1000:0` all count, while an absent, `null`, empty-string, or non-string `User` returns `false`.
4. `decideExecCreate`: when the target ID equals `agent.dockerBuilder` and `hasExplicitUser` is true, returns `deny(DOCKER_BUILDER_EXEC_USER_REASON, "forbidden")`; otherwise returns `allow(request.forward)` unchanged, keeping `User: unrestricted` for every other agent container.
5. `docker-builds.ts`: in `assertBuildsSucceed`, add a command running `docker exec -u 0 <builder> id` to the first scripted turn after `buildWithBuildx`, assert it with `assertDockerRefused` and the refusal pattern, and mention the refusal in the scenario's doc comment; the existing later buildx builds remain unchanged.

**Test scenarios:**

`test/runtime-security/docker-access/request-policy/exec-route-policies.test.ts`:
- `[exec-create] User "0" into the Docker builder is rejected with forbidden status`
- `[exec-create] User "root" into the Docker builder is rejected with forbidden status`
- `[exec-create] User "0:0" into the Docker builder is rejected with forbidden status`
- `[exec-create] User "1000:0" into the Docker builder is rejected with forbidden status`
- `[exec-create] an exec with an empty-string User into the Docker builder is allowed and forwarded`
- `[exec-create] an exec without a User into the Docker builder is allowed and forwarded`
- `[exec-create] an explicit User into another container of the agent is allowed and forwarded`

`test/integration/scenarios/docker-builds.ts`:
- an exec as root into the Docker builder is refused while a buildx build succeeds

**Constraints:**
- Every refused case returns `forbidden` with the exact reason `User must be empty when exec'ing into the Docker builder, which runs only as its default user; omit docker exec's --user/-u flag`; the proxy adds the `nono-paseo:` prefix, so the reason text does not repeat it.
- Keep `User: unrestricted` in `execCreateFields`; exec-start, exec-resize, exec-inspect, and execs into the agent's other containers are unchanged.
- Do not restrict or test the known limits (archive upload into the Docker builder, `VolumesFrom` naming it, pid/ipc namespace sharing).
- The integration assertion uses `assertDockerRefused` with a pattern including the `nono-paseo:` prefix and the full reason message, and adds no new agent.
- The request-policy test support's `decide` helper judges with `request.agent ?? snapshot()`, so existing callers keep the default fixture snapshot.
- Keep `decideExecCreate` under 40 physical lines, place `hasExplicitUser` after its caller, and name only domain terms or concrete effects (`docs/CODING_GUIDELINES.md`).

**Verify:** `pnpm run typecheck` and `node --experimental-import-text --test test/runtime-security/docker-access/request-policy/exec-route-policies.test.ts` — all scenarios pass; `pnpm run build && pnpm test:integration` — the Docker builds scenario passes with the refusal and the builds

**Commit:** `fix: refuse a user on exec into the Docker builder`
