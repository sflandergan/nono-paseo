# Spec: restrict the User of an exec into the Docker builder

Specifies the fix for [#53](https://github.com/sflandergan/nono-paseo/issues/53).

## Goal

An exec-create into the agent's **Docker builder** is accepted only when its `User`
field is empty or absent; any explicit `User` is refused with a clear reason that
tells the agent not to set a user. Execs into the agent's other containers are
unchanged, and buildx builds keep working.

This is inexpensive hardening, not a security boundary. Host files outside the workspace
directory stay protected by the Docker request policy's limits on mounts, privileges,
devices, and namespaces, and by the Docker builder having no host mounts. Root in the
Docker builder does not change that: reaching the host from there still needs a kernel
exploit, a risk ADR 0004 accepts.

## Known limits

The rule covers direct execs only. Two other allowed routes let an agent place root-owned
files in its Docker builder: an archive upload into it, and a container whose
`VolumesFrom` names it. They may still lead to root there; this was not confirmed. They
are accepted for the reason above and stay unchanged.

## Background

`request-policy/route-policies/exec-route-policies.ts` sets `User: unrestricted` in
`execCreateFields`, so `decideExecCreate` allows any `User` as long as the target
container is one of the agent's own Docker objects. The agent's Docker builder is one
of those objects, so `docker exec -u 0 <builder>` is accepted.

That matters only for the Docker builder, because it alone runs with
`seccomp=unconfined` and `apparmor=unconfined` (ADR 0004), and that decision leans
partly on the builder running as a non-root user. An exec as root there gets Docker's
default capabilities with no seccomp or AppArmor confinement — more surface for a
host/VM kernel exploit than ADR 0004 assumes. The agent's other containers keep
Docker's default seccomp and AppArmor profiles, so root in them is ordinary Docker and
stays allowed.

Reproduced against `moby/buildkit:rootless`: a default exec lands on `uid=1000` with
an empty `CapEff` and `Seccomp:0`; `exec -u 0` lands on `uid=0` with full default
capabilities and still `Seccomp:0`.

## Non-goals

- Changing the Docker builder's security options; ADR 0004 stands.
- Restricting exec-start, exec-resize, or exec-inspect — they carry no `User`.
- Restricting `User` on execs into the agent's other containers: many images need root,
  and those containers keep Docker's default seccomp and AppArmor profiles.
- Closing the routes under Known limits, or replacing existing Docker builders.
- The pid/ipc namespace-sharing angle: a container that shares the builder's PID or
  IPC namespace is a separate container with its own mount namespace and Docker's
  default seccomp/AppArmor profiles, so it does not gain root inside the builder's
  filesystem. Confirmed out of scope.

## Architecture

One bounded change in the Docker request policy, judged by full container ID like every
other ownership decision.

1. **The policy snapshot carries the Docker builder's ID.** Add
   `dockerBuilder: ContainerId | null` to `AgentDockerObjectsSnapshot` in
   `agent-docker-objects.ts`, populated by `snapshotObjects` from the already-tracked
   `objects.dockerBuilder`. No persisted-state change: `dockerBuilder` is already saved
   and already part of the live objects; only the in-memory snapshot gains the field.

2. **`decideExecCreate` becomes Docker-builder-aware.** After the existing
   `denyUnlessAgentContainer` check, resolve the target reference to its full ID via
   `dockerObjects.containerId`. When that ID equals `agent.dockerBuilder` and the
   reviewed body carries a non-empty `User`, return a `deny(..., "forbidden")`.
   Otherwise allow exactly as today. `User: unrestricted` stays in `execCreateFields`,
   so other containers are untouched. A private helper (an "explicit User" predicate: a
   non-empty string value) keeps the rule readable and the function within the 40-line
   limit.

### Rule

Any non-empty `User` on an exec-create into the Docker builder is refused. An empty or
absent `User` is allowed, so the exec runs as the builder's default non-root user. The
rule does not parse the `User` value: `0`, `root`, `0:0`, and `1000:0` are all refused
by the single "non-empty" test, matching every refused case in the issue. buildx's
remote driver execs into the builder without a `User`, so builds are unaffected.

## Data flow

Unchanged except for the new snapshot field. buildx execs into the builder with no
`User` → allowed. The plugin's own mirror/store/channel commands run through
`openDockerBuilderExec` directly on the daemon, not through the Docker daemon proxy, so
they never reach this policy and keep running as the builder's default user.

## Error handling

A refused exec returns `deny(reason, "forbidden")` → HTTP 403 with body
`{"message": "nono-paseo: <reason>"}`. The exec-create call is plain JSON (not the
upgraded exec-start), so it travels the `sendErrorReply` path and the Docker CLI prints
it verbatim. The agent or user sees:

```
Error response from daemon: nono-paseo: <reason>
```

The reason (the proxy adds the `nono-paseo:` prefix, so the reason text does not repeat
it) is:

```
User must be empty when exec'ing into the Docker builder, which runs only as its default user; omit docker exec's --user/-u flag
```

It names the API field (`User`) that the policy governs and the concrete CLI
remediation (`docker exec` without `--user`/`-u`), following the `BUILDKIT_HINT`
precedent so an agent learns from one failed attempt not to set a user id. No new
failure modes are introduced.

## Testing

- **Unit** — `request-policy/exec-route-policies.test.ts`: with the target marked as
  the Docker builder in the snapshot, an exec-create with `User` of `0`, `root`,
  `0:0`, and `1000:0` is each refused with `forbidden` and the message above; an
  empty-string `User` and an absent `User` are allowed and forwarded; an exec-create
  into a non-builder agent container still accepts an explicit `User`. This requires
  the request-policy test support (`request-policy-test-support.ts` / `resolvedObjects`)
  to let a snapshot name a container as the Docker builder.
- **Unit** — `agent-docker-objects.test.ts`: `snapshot()` reports the recorded
  `dockerBuilder` ID, and `null` when none is recorded.
- **Integration** — `test/integration/scenarios/docker-builds.ts`: fold in a check that
  `docker exec -u 0` into the agent's Docker builder is refused while a buildx build
  still succeeds, reusing the existing builds scenario and its refusal helper.

Verification baseline per `AGENTS.md`: `pnpm run typecheck`, `pnpm test`,
`pnpm run format:check`, and the Docker integration suite for the builder exec and build
behaviour (`docs/TESTING.md`).

## Rollout / migration

None. No persisted-state format change and no configuration change — an in-memory
snapshot field plus one policy rule. Existing agents and their recorded Docker builders
are unaffected; the next exec into a builder is judged by the new rule.

## UI Design

ui-design: not-required

## Open questions

None.
