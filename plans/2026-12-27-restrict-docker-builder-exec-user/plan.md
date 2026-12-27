# Restrict the User of an exec into the Docker builder Implementation Plan

**Goal:** Refuse an exec-create with a non-empty `User` when its target is the agent's Docker builder, while execs into the agent's other containers and buildx builds keep working.

**Approach:** Carry the already-saved Docker builder ID in the request policy's in-memory agent snapshot, then have `decideExecCreate` compare the resolved target container ID with it and deny an explicit `User`. Prove the rule with unit tests at the policy and snapshot layers and fold a refusal check into the existing Docker builds integration scenario.

**File tree:**

```text
src/runtime-security/docker-access/
├─ agent-docker-objects.ts (modified)
└─ request-policy/
   └─ route-policies/
      └─ exec-route-policies.ts (modified)
test/runtime-security/docker-access/
├─ agent-docker-objects.test.ts (modified)
└─ request-policy/
   ├─ exec-route-policies.test.ts (modified)
   └─ request-policy-test-support.ts (modified)
test/integration/scenarios/
└─ docker-builds.ts (modified)
```

**Call flow:**

```text
exec-create Docker request in the Docker daemon proxy
└─► decideExecCreate (modified)
    ├─► denyUnlessAgentContainer
    ├─► ResolvedDockerObjects.containerId
    └─► hasExplicitUser (new)
```

**Decisions beyond the spec:**

- Name the private predicate `hasExplicitUser`, taking the reviewed body (`Readonly<Record<string, unknown>> | null`) and returning `boolean`; the spec requires an "explicit User" predicate but not a name, and this name states the decision.
- Hold the refusal reason in a private module constant `DOCKER_BUILDER_EXEC_USER_REASON` in `exec-route-policies.ts`, following the `BUILDKIT_HINT` constant precedent so `decideExecCreate` stays short and readable.
- Extend the request-policy test support so `SnapshotOptions` accepts `dockerBuilder?: ContainerId | null` (default `null`) and `DecideOptions` accepts `agent?: AgentDockerObjectsSnapshot` (default `snapshot()`); the helper currently always judges with the default fixture snapshot, so a builder test needs a per-request snapshot.
- Fold the integration refusal check into `assertBuildsSucceed`: add an `execAsRootIntoBuilder` command to its first scripted turn after `buildWithBuildx` and assert it with `assertDockerRefused`; the scenario's later buildx builds still prove builds keep working, and no extra agent or turn is needed.

**Domain model:**

| Glossary term | Modules and types | Value objects introduced or reused |
|---|---|---|
| Agent Docker object | `AgentDockerObjectsSnapshot` in `agent-docker-objects.ts`; `decideExecCreate` ownership via `denyUnlessAgentContainer` | Reuses `ContainerId` |
| Docker builder | `AgentDockerObjectsSnapshot.dockerBuilder` in `agent-docker-objects.ts`; builder check in `exec-route-policies.ts` | Reuses `ContainerId` |
| Docker object ID | Ownership and the builder comparison both use the resolved full container ID through `ResolvedDockerObjects.containerId` | Reuses `ContainerId` |
| Docker request policy / Docker route policy | `execRoutePolicies`, `decideExecCreate`, `hasExplicitUser` in `exec-route-policies.ts` | Reuses `DockerPolicyDecision` |
| Request field | `User` in the exec-create JSON body; `hasExplicitUser` predicate | — |

No glossary terms are added or changed.

**Global constraints:**

- The refusal message is exactly `User must be empty when exec'ing into the Docker builder, which runs only as its default user; omit docker exec's --user/-u flag`; the daemon proxy adds the `nono-paseo:` prefix.
- `User: unrestricted` stays in `execCreateFields`; execs into the agent's other containers are unchanged.
- No persisted-state format change, configuration change, Docker builder security-option change, or ADR change.
- Known limits stay out of scope: archive uploads into the Docker builder, a container whose `VolumesFrom` names it, and pid/ipc namespace sharing.
- Follow `docs/CODING_GUIDELINES.md`: private helpers below callers, no function body over 40 physical lines without justification, and keep new names tied to domain terms.

**Docs used:** `docs/agents/planner.md`, `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md`, `docs/adr/index.md`, `docs/adr/0004-buildkit-through-per-agent-docker-builders.md`, `docs/features/index.md`, `docs/features/docker-access.md`, `docs/features/docker-builder.md`, `docs/LOGGING.md`, `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`, and the approved spec `plans/2026-12-27-restrict-docker-builder-exec-user/spec.md`.

**Verification baseline:** per `docs/TESTING.md` and `AGENTS.md`, run in order `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, and `pnpm test:integration`.

| Done | Task | Objective | Plan |
|---|---|---|---|
| [ ] | 01 — Carry the Docker builder ID in the agent snapshot | Request policy snapshots report the agent's recorded Docker builder ID. | [tasks/01-carry-docker-builder-id-in-agent-snapshot.md](tasks/01-carry-docker-builder-id-in-agent-snapshot.md) |
| [ ] | 02 — Refuse an explicit User on an exec into the Docker builder | An exec-create into the agent's Docker builder with a non-empty `User` is refused with the clear message, while other containers and builds are unchanged. | [tasks/02-refuse-explicit-user-on-docker-builder-exec.md](tasks/02-refuse-explicit-user-on-docker-builder-exec.md) |
