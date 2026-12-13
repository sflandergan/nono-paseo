# 05 — Authorise exec instances through their container

**Objective:** An exec start, resize, or inspect is allowed only when the daemon reports that the exec instance runs in one of the agent's containers, so exec authorisation survives plugin restarts and the proxy keeps no exec state.

**Branch:** `feature/14-docker-access`.

**Behaviour change (operator decision in review):** exec instances are no longer remembered by the
plugin. Glossary: "an exec instance belongs to whoever owns its container".

**Files:**
- Modify: `src/runtime-security/docker-access/reference-resolution.ts` → rename (`git mv`) to `docker-object-resolution.ts`; export `resolveDockerObjectReferences`
- Modify: `src/runtime-security/docker-access/routes.ts` (exec routes carry an exec reference to resolve)
- Modify: `src/runtime-security/docker-access/policy.ts`, `resource-rules.ts` (exec rules), `decisions.ts` (resolved-objects interface)
- Modify: `src/runtime-security/docker-access/proxy-responses.ts` (stop recording exec creates; drop `exec-create` from buffered routes)
- Modify: `src/runtime-security/docker-access/agent-docker-objects.ts` (delete the exec map and its methods)
- Modify tests: `policy-test-support.ts`, `resource-rules.test.ts`, `proxy.test.ts`, `fake-docker-daemon.ts`, `agent-docker-objects.test.ts`

**Dependencies:** tasks 03, 04.

## Design

- The request policy's first stage already lists the Docker object references a request uses
  (containers, networks). Add exec instances: the route's `:exec` path segment becomes an
  `ExecId` (parse with `parseExecId`; an invalid ID is denied as malformed before any daemon call).
- Resolution asks the daemon `GET /exec/{id}/json` once per distinct exec ID and reads its
  `ContainerID` with `parseContainerId`. Unknown exec (non-200) → `null`.
- The resolved-objects interface gains `containerOfExec(execId: ExecId): ContainerId | null`
  (answered by the daemon, not by the agent's Docker objects).
- Exec rules: unknown exec → deny with HTTP 404 "no such exec instance: <id>"; exec whose container
  is not one of the agent's → deny "exec instance <id> runs in a container that does not belong to
  this agent" (403). Otherwise allow as today (exec start body checks unchanged).
- Exec create keeps its current check (the path container must be the agent's) and is no longer
  recorded; remove `addExec`, `containerOfExec`, and the exec cascade on container removal from
  `AgentDockerObjects`.

## Steps

- [x] **Step 1: Failing tests.**
  - `fake-docker-daemon.ts`: answer `GET /exec/:id/json` with `{ "ID": id, "ContainerID": <full id> }` for execs it created, 404 otherwise.
  - `resource-rules.test.ts`: replace the exec fixture that relied on the agent's exec map with a resolved-objects fixture; tests:
    "starting, inspecting, and resizing an exec instance in the agent's container is allowed";
    "an exec instance in another container is refused";
    "an exec instance the daemon does not know is reported as not found";
    "a malformed exec ID is refused without asking the daemon".
  - `proxy.test.ts`: "an exec instance created before the plugin restarted can still be started" —
    create an exec through one proxy, close it, start a new proxy with freshly loaded agent Docker
    objects, start the exec; assert it streams output.
  - `agent-docker-objects.test.ts`: delete "exec IDs are remembered only while the plugin process
    runs" and "removing a container also forgets the execs that ran in it" (behaviour removed).
  Run `pnpm test` — the new tests fail.

- [x] **Step 2: Implement** the design.

- [x] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test` exit 0.
  `grep -rn "addExec\|containerOfExec" src/runtime-security/docker-access/agent-docker-objects*.ts` prints nothing.

- [x] **Step 4: Commit.**
  ```bash
  git add -A src test
  git commit -m "feat: authorise exec instances through the container they run in"
  ```
