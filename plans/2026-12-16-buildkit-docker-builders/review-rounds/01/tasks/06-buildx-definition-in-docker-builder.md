# Task 06 — buildx builder definition in the Docker builder module, within the launch budget

**Objective:** Writing an agent's buildx builder definition at launch lives in the
`docker-builder/` module, honors Paseo's abort signal, and stays within the time budget of the
`agent.open.before` hook.

**Findings:** F8 (PR thread 4987418362: "Why is so much of the buildx internals in the general
docker access?") and F5 (low).

## Context

All paths are under `src/runtime-security/docker-access/` unless they are absolute.

- `docker-access.ts` holds a private `writeBuildxDefinition(agentId, deps)` and its
  `BuildxDefinitionDependencies` interface. The function:
  1. Resolves the real daemon socket with `realpath(await daemonSocket.available())` and
     validates it with `unixSocketPath`.
  2. Calls `writeBuildxBuilderDefinition({ paseoHome, agentId, daemonSocket, env })`.
  3. Calls `dockerBuilders.pullImageInBackground()`.
  4. On any error, logs
     `nono-paseo: the buildx builder definition for agent "<id>" could not be written (<reason>); opening with the legacy builder only`
     and returns `null`.

  `openAgent` calls it after `proxyRegistry.open`.
- `docker-builder/buildx-builder-definition.ts` `runBuildxCreate` calls `execFile("docker", …)`
  with `timeout: 15_000` and no `signal`.
- `src/runtime-security/profile-application/nono.ts`:
  - `buildNonoLaunchCommand` starts its own 30 s `HOOK_BUDGET_MS` deadline after `openAgent`
    returns, so a slow `buildx create` (up to 15 s) is added on top.
  - `applyProfile` passes `{ signal: context.signal }` to it; `openAgent` receives the same
    `context: PluginHookContext`.
- Behavior to keep (`spec.md`, "Launch"): a failed definition never refuses a launch, and the
  image pull starts only after the definition was written.

## Files

- Modify: `src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts`
- Test: `test/runtime-security/docker-access/docker-builder/buildx-builder-definition.test.ts`
- Test: `test/runtime-security/docker-access/docker-access.test.ts`

## Steps

- [ ] **Failing test (signal).** In `buildx-builder-definition.test.ts`, add
  `"an aborted opening stops docker buildx create and rejects"`:
  - Use a docker script that sleeps (`#!/bin/sh\nsleep 10\n`).
  - Pass an `AbortController` signal in the request, abort it after 50 ms, and expect a rejection
    within about 2 s.

- [ ] **Failing test (budget).** In the same file, add
  `"docker buildx create that outlasts the remaining launch budget is stopped"`:
  - Pass `deadline: Date.now() + 200` with the sleeping script.
  - Expect a rejection within about 2 s.

- [ ] **Run**
  `node --test test/runtime-security/docker-access/docker-builder/buildx-builder-definition.test.ts`.
  Expected: both tests fail.

- [ ] **Bound `buildx create`.**
  - Add `readonly signal?: AbortSignal` and `readonly deadline: number` (epoch ms) to
    `BuildxBuilderDefinitionRequest`. Document them: the opening's abort signal, and the time by
    which the launch must be ready.
  - `runBuildxCreate` passes
    `signal` and `timeout: Math.max(1, Math.min(BUILDX_CREATE_TIMEOUT_MS, deadline - Date.now()))`
    to `execFile`.
  - Update the function JSDoc to say it rejects when aborted or out of time.

- [ ] **Move the launch step into the module.** In `buildx-builder-definition.ts`:
  1. Export `openBuildxBuilderDefinition`, moved from `docker-access.ts`. Its dependencies are
     `logger`, `env`, `daemonSocket`, `resolvePaseoHome`, `pullImageInBackground: () => void`,
     the `signal`, and the `deadline`.
  2. Keep the realpath step, the pull after a successful write, and the exact warning text.
  3. Document that it never rejects and returns `null` on failure, so a failed Docker access
     setup never refuses a launch.
  4. Delete `writeBuildxDefinition` and `BuildxDefinitionDependencies` from `docker-access.ts`,
     along with any `realpath`, `unixSocketPath`, and `describeError` imports that become unused.

- [ ] **Share one budget.**
  - Move `HOOK_BUDGET_MS` from `profile-application/nono.ts` into its own module,
    `src/runtime-security/hook-budget.ts`, exporting `HOOK_BUDGET_MS = 30_000` and
    `hookDeadlineFrom(now = Date.now())`. Header comment: the time Paseo gives one
    `agent.open.before` hook.
  - In `nono.ts`, import it and accept an optional `deadline` in
    `BuildNonoLaunchCommandOptions`, defaulting to `hookDeadlineFrom()`.
  - In `index.server.ts`, compute `const deadline = hookDeadlineFrom()` at the start of the hook
    and pass it to both `dockerAccess.openAgent(agentId, context, deadline)` and `applyProfile`.
    Give `applyProfile`'s options a required `deadline: number` and forward it to
    `buildNonoLaunchCommand`.
  - `openAgent` passes `context.signal` and the deadline to `openBuildxBuilderDefinition`.

  Plugin-entrypoint composition remains the only place where the features meet.

- [ ] **Keep the existing tests green.** The `docker-access.test.ts` tests (lines 324–363) that
  cover writing, pulling, and a failing `buildx create` keep passing. Pass `deadline` wherever
  tests call the changed functions. Add `"an aborted opening opens the agent without a buildx definition"`
  to `docker-access.test.ts`: install a sleeping docker script, abort the context's signal, and
  expect `opening.buildx === null` with the socket still answering ping.

- [ ] **Verify:**
  `node --test test/runtime-security/docker-access/docker-builder/buildx-builder-definition.test.ts test/runtime-security/docker-access/docker-access.test.ts test/runtime-security/profile-application/*.test.ts test/runtime-security/plugin-entrypoint.test.ts`
  passes. Then run `pnpm run typecheck`, `pnpm run format`, and `pnpm test`.

- [ ] **Commit:** `Write buildx builder definitions from the Docker builder module within the hook budget`
