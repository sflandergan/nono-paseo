# 09 — Docker access lifecycle and entrypoint composition

**Objective:** The plugin entrypoint composes Docker access and profile application, Docker access only manages the per-agent Docker daemon proxy and the agent's Docker objects across the agent lifecycle, and it reports through a logger port.

**Branch:** `feature/14-docker-access`.

**Findings:** F3 (`settle`, state with `warn`), F5 (`OPENCODE_PROVIDER`), F6; feedback T-container-access:44/45/48/88/98.

**Files:**
- Modify: `src/index.server.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`
- Create: `src/runtime-security/covered-provider.ts` (single `OPENCODE_PROVIDER` / `isCoveredOpening(request)`)
- Modify tests: `test/runtime-security/docker-access/docker-access.test.ts`, `test/runtime-security/profile-application/apply-profile.test.ts`

**Dependencies:** task 08.

## Design

```ts
// index.server.ts (composition only)
const contribution: PluginServerContribution = (server) => {
  const dockerAccess = createDockerAccess({ logger: consoleLogger });
  const removeHooks = [
    server.addHook("agent.open.before", async ({ request }, context) => {
      if (!isCoveredOpening(request)) return request;
      const dockerDaemonProxySocket = await dockerAccess.openAgent(agentIdFrom(request.agentId), context);
      return applyProfile(request, context, { dockerDaemonProxySocket });
    }),
    server.addHook("agent.archive.after", ({ agent }, context) =>
      dockerAccess.archiveAgent(agentIdFrom(agent.id), context)),
  ];
  return async () => { for (const remove of removeHooks) remove(); await dockerAccess.shutdown(); };
};
```

`DockerAccess`:
- `openAgent(agentId, context): Promise<UnixSocketPath | null>` — start or reuse the agent's Docker
  daemon proxy; `null` when Docker access is unavailable (reason logged once per process). Never
  throws: Docker access never refuses a launch.
- `archiveAgent(agentId, context): Promise<void>` — stop the proxy, remove the agent's Docker
  objects from the daemon (containers, then networks, then volumes), delete the agent's file once
  nothing is left.
- `shutdown(): Promise<void>` — close every proxy, keep all agent Docker objects, and wait for the
  plugin-start clean-up to finish (replaces `stopAll` + `settle`).
- The plugin-start clean-up ("removes the Docker objects of archived and missing agents") keeps its
  trigger (first hook) and behaviour; name it `cleanUpArchivedAgents`.
- Internals are split by concern: a proxy registry (start/reuse/stop per agent), the archive
  removal (daemon calls via `DockerDaemonClient`), and the clean-up. No object named `state`; no
  function stored on a state object; the logger is a `DockerAccessLogger` dependency.
- Socket path layout (`<paseoHome>/nono-paseo/docker/<AgentPathKey>.sock`) is built with
  `unixSocketPath(...)`; the too-long case logs and returns `null` as today.

`applyProfile` option renamed `dockerProxySocketPath?: string | null` →
`dockerDaemonProxySocket?: UnixSocketPath | null`; it no longer needs its own provider check beyond
what `isCoveredOpening` provides (keep a guard if `applyProfile` is still called for other
providers in tests, using the shared helper).

## Steps

- [x] **Step 1: Tests.** Update `docker-access.test.ts` to the new API, keeping every scenario
  (reuse on reopen, stale socket replaced, no Docker → unchanged launch reported once, archive order,
  refused removal stays for next start, clean-up of archived/missing agents, Paseo cannot report →
  kept, other provider untouched, closing an agent keeps its proxy, plugin cleanup keeps objects).
  The "other provider" and "launch gains the socket grant and environment" scenarios move to a test
  of the entrypoint composition (`test/runtime-security/plugin-entrypoint.test.ts`) if they no
  longer belong to Docker access. Failing.
- [x] **Step 2: Implement** the design. `grep -rn '"opencode"' src` matches only `covered-provider.ts`. (Controller-accepted exception: the Paseo runtime directory segment `"opencode"` in `opencode-runtime-directory.ts` is a path literal, not a provider comparison; provider matching is single-sourced in `covered-provider.ts`.)
  `grep -rnE "settle\(|stopAll|AccessState|warn:" src/runtime-security/docker-access` prints nothing.
- [x] **Step 3: Audit** the changed exported declarations (JSDoc for lifecycle, error, and security
  behaviour) and function length (≤ 40 lines).
- [x] **Step 4: Full gate.** In order: `pnpm run typecheck`, `pnpm test`, `pnpm build`,
  `pnpm test:integration` — all exit 0. Report any unavailable command with its exact exit code; it
  is never a skip.
- [x] **Step 5: Commit.**
  ```bash
  git add -A src test
  git commit -m "refactor: compose Docker access and profile application in the entrypoint"
  ```
