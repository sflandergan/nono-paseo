# Task 03 — Prove the builder is visible before the first build

## Objective

Extend the Docker integration scenario so that, on fresh sandboxed agents that have run
nothing yet, `docker ps -a` shows the agent's Docker builder and `docker buildx ls` reports
the `nono-paseo` builder. `docker buildx ls` inspects the builder container by name, so the
existing inspect trigger provisions it; no further trigger is added.

## Files

- Modify: `test/integration/scenarios/docker-builds.ts` (scenario doc comment lines 39-48,
  `scenarioDockerBuilds` try block lines 55-57, new helper after `buildNames` line 113)

## Dependencies

Task 01 (provisioning on container list) and Task 02 (`Created` in reduced rows; the
integration suite must run against the final code).

## Interfaces

- Consumes (all already imported by `docker-builds.ts`; no new imports):
  - `createAgent(environment, marker, title)` and `archiveAgent(environment, id)` from
    `../support/agents.ts` (`title` is the agent's display title; no prompt is sent)
  - `runScriptedTurn(environment, agent, token, commands)` and
    `assertSuccess(call)` from `../support/sandboxed-turn.ts` — each named command runs in
    order inside the sandbox and returns its shell tool call (`call.output`, `call.exitCode`)
  - `hostDockerHas(kind, name)` from `../support/host-docker.ts` — checks the real host daemon
    that the disposable integration daemon exposes
  - `buildNames(agentId)` (same file, lines 99-113), whose `builder` field is
    `nono-paseo-<first-16-hex-of-sha256(agentId)>-builder` — the exact container name the
    plugin provisions, independently recomputed here
  - From Task 01: `provisionDockerBuilderOnInspectOrList(matched, context)` triggering on
    `container-inspect` naming the Docker builder and on `container-list`; `docker buildx ls`
    reaches the builder through the inspect
- Produces:
  - `assertBuilderVisibleBeforeAnyBuild(environment: Environment): Promise<void>` (not
    exported) in `docker-builds.ts`, called as the first step of `scenarioDockerBuilds`,
    before `assertBuildsSucceed`. It uses two separate fresh agents so each command is the
    first Docker operation of its agent:
    - list-first agent: `docker ps -a` output contains the builder container name, and the
      host daemon has that container;
    - buildx-first agent: `docker buildx ls` output contains the builder container name, and
      the host daemon has that container.
    Both agents are archived in `finally` (archiving removes their builders), mirroring
    `assertFailedProvisioningIsReported` in the same file.

## Background for this task (read before Step 1)

- `scenarioDockerBuilds` (`docker-builds.ts:49`) is the integration proof for BuildKit:
  builds succeed through the per-agent Docker builder, the builder stops when idle and
  restarts, and archiving removes it. Its agent is fresh at scenario start, but the first
  thing it does today is write a Dockerfile and build — by then the builder necessarily
  exists, so the scenario cannot observe pre-build visibility. This task adds that
  observation before the builds.
- Two fresh agents are required because the checks would mask each other on one agent:
  whichever command ran first would provision the builder, and the second command's output
  would then prove nothing about its own traversal. The buildx-first agent in particular is
  the regression proof that `docker buildx ls` inspects the builder container by name before
  connecting (the path `buildx build` uses). The host-daemon assertion
  (`hostDockerHas("container", builder)`) is what proves provisioning actually happened,
  beyond whatever the CLI chose to print.
- The integration image carries the Docker CLI with system-wide buildx and compose plugins
  (`docs/TESTING.md`), so `docker buildx ls` runs inside the sandbox without the host
  plugin-discovery problem tracked in #36/#37/#38. This task adds no sandbox grants.
- Runner facts: `pnpm test:integration` executes `test/integration/profile-application.test.ts`,
  whose single test (20-minute timeout) runs `scenarioDockerBuilds` as the subtest
  "a sandboxed agent builds images with BuildKit through its Docker builder". There is no
  per-scenario filter; a run executes the whole suite. Build first (`pnpm build`) because
  the suite runs the built `dist/`.
- A container list now provisions the Docker builder, restarts it when stopped, and re-arms its
  idle timer. The existing idle scenario in `docker-builds.ts` (lines 215-235) asserts the
  builder stops when idle and restarts on the next build. If the suite fails there, first check
  whether a sandboxed command issued a container list inside the idle window (for example
  `docker compose build`) and keeps the builder running.
- Prerequisites and failure reporting follow `docs/TESTING.md`: the suite pulls builder and
  frontend images (outbound network) and the rootless builder must be able to start on the
  host daemon (Ubuntu 24.04 user-namespace AppArmor note). If the suite cannot run, report
  the exact command and exit code as failed/unavailable — never substitute a weaker check.

## Steps

- [ ] **Step 1: Extend the scenario doc comment**

In `test/integration/scenarios/docker-builds.ts`, replace lines 39-41 (the opening of the
`scenarioDockerBuilds` doc comment):

```ts
/**
 * An agent of a supported provider builds images with BuildKit through its own Docker builder:
 * `docker buildx build --load`, plain `docker build`, and `docker compose build` of a Dockerfile
```

with:

```ts
/**
 * On fresh agents, `docker ps -a` and `docker buildx ls` each show the agent's Docker builder
 * before any build runs; then an agent of a supported provider builds images with BuildKit
 * through its own Docker builder: `docker buildx build --load`, plain `docker build`, and
 * `docker compose build` of a Dockerfile
```

(Keep the remainder of the comment — lines 42-48 — unchanged; it now reads as a continuation
of the builds sentence.)

- [ ] **Step 2: Call the visibility check first in the scenario**

In `scenarioDockerBuilds`, replace lines 55-57:

```ts
  let archived = false;
  try {
    await assertBuildsSucceed(environment, agent, names);
```

with:

```ts
  let archived = false;
  try {
    await assertBuilderVisibleBeforeAnyBuild(environment);
    await assertBuildsSucceed(environment, agent, names);
```

- [ ] **Step 3: Add the visibility helper**

Insert this helper immediately after `buildNames` (after line 113, before
`assertBuildsSucceed` at line 115). It uses only imports already present in the file
(`createAgent`, `archiveAgent`, `runScriptedTurn`, `assertSuccess`, `hostDockerHas`,
`uniqueName`, `Environment`, `PaseoAgentHandle` is not needed directly):

```ts
/**
 * On two fresh agents that have run nothing yet, a container listing and a builder listing
 * each surface the agent's Docker builder before any build: `docker ps -a` provisions it
 * through the container-list trigger, and `docker buildx ls` reaches it by inspecting it by
 * name, the same traversal `docker buildx build` makes. Each agent is archived afterwards,
 * which removes its Docker builder.
 */
async function assertBuilderVisibleBeforeAnyBuild(environment: Environment): Promise<void> {
  const listAgent = await createAgent(
    environment,
    "docker-builds-list-first",
    "docker builder list first",
  );
  const listNames = buildNames(listAgent.id);
  try {
    const calls = await runScriptedTurn(environment, listAgent, uniqueName("listfirst"), {
      listContainers: "docker ps -a",
    });
    assertSuccess(calls.listContainers);
    assert.ok(
      calls.listContainers.output.includes(listNames.builder),
      `expected the Docker builder in the container listing: ${calls.listContainers.output}`,
    );
    assert.equal(
      await hostDockerHas("container", listNames.builder),
      true,
      "the host daemon has the Docker builder listed by the fresh agent",
    );
  } finally {
    await archiveAgent(environment, listAgent.id).catch(() => undefined);
  }

  const buildxAgent = await createAgent(
    environment,
    "docker-builds-buildx-first",
    "docker builder buildx first",
  );
  const buildxNames = buildNames(buildxAgent.id);
  try {
    const calls = await runScriptedTurn(environment, buildxAgent, uniqueName("buildxfirst"), {
      listBuilders: "docker buildx ls",
    });
    assertSuccess(calls.listBuilders);
    assert.ok(
      calls.listBuilders.output.includes(buildxNames.builder),
      `expected the Docker builder in the builder list: ${calls.listBuilders.output}`,
    );
    assert.equal(
      await hostDockerHas("container", buildxNames.builder),
      true,
      "the host daemon has the Docker builder reached by docker buildx ls on the fresh agent",
    );
  } finally {
    await archiveAgent(environment, buildxAgent.id).catch(() => undefined);
  }
}
```

- [ ] **Step 4: Typecheck, build, and run the integration suite**

Run: `pnpm run typecheck`
Expected: PASS (the new helper introduces no new imports or types).

Run: `pnpm test`
Expected: PASS (all unit suites; Tasks 01-02 already ran the touched files focused, this is
the full-suite confirmation against the final code).

Run: `pnpm run format`
Expected: completes. Then `pnpm run format:check`, expected PASS.

Run: `pnpm build`
Expected: PASS.

Run: `pnpm test:integration`
Expected: PASS — including the subtest "a sandboxed agent builds images with BuildKit
through its Docker builder", whose new first step proves both fresh-agent listings. This
run takes a while (single-test timeout is 20 minutes); let it finish.

If the suite fails inside `assertBuilderVisibleBeforeAnyBuild`, report the exact command, exit
code, and failing assertion as a failed gate (`docs/TESTING.md`); do not add a provisioning
trigger to make it pass. If it fails for an unrelated reason (registry/network/AppArmor
prerequisites in `docs/TESTING.md`), fix the environment or report the exact command and exit
code.

- [ ] **Step 5: Commit the integration proof**

Commit only after Step 4 passed:

```bash
git add test/integration/scenarios/docker-builds.ts
git commit -m "test: prove the Docker builder is visible before the first build"
```

## Acceptance checks

- On a fresh agent whose first Docker command is `docker ps -a`, the listing contains the
  builder container name and the host daemon has that container (Task 01's list trigger,
  end to end through a real sandboxed agent).
- On a separate fresh agent whose first Docker command is `docker buildx ls`, the builder
  list contains the builder container name and the host daemon has that container (the
  existing inspect trigger).
- The rest of `scenarioDockerBuilds` is unchanged and still passes (builds, insecure-build
  bound, daemon-BuildKit refusal, failed-provisioning reporting, idle stop/restart,
  archive removal).
