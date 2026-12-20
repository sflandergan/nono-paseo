# Task 03 — Prove the builder is visible before the first build

## Objective

Extend the Docker integration scenario so that, on fresh sandboxed agents that have run
nothing yet, `docker ps -a` shows the agent's Docker builder and `docker buildx ls` reports
the `nono-paseo` builder — recording which request traversal buildx uses, and adding the
exec-create provisioning fallback (fully specified below) only if that traversal proves it
necessary.

## Files

- Modify: `test/integration/scenarios/docker-builds.ts` (scenario doc comment lines 39-48,
  `scenarioDockerBuilds` try block lines 55-57, new helper after `buildNames` line 113)
- Conditionally modify (fallback only, Step 6): `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts`,
  `src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts:28,48`,
  `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`

## Dependencies

Task 01 (provisioning on container list) and Task 02 (`Created` in reduced rows; the
integration suite must run against the final code). Task 04's ADR wording depends on this
task's recorded finding.

## Interfaces

- Consumes (all already imported by `docker-builds.ts`; no new imports):
  - `createAgent(environment, marker, prompt)` and `archiveAgent(environment, id)` from
    `../support/agents.ts`
  - `runScriptedTurn(environment, agent, token, commands)` and
    `assertSuccess(call)` from `../support/sandboxed-turn.ts` — each named command runs in
    order inside the sandbox and returns its shell tool call (`call.output`, `call.exitCode`)
  - `hostDockerHas(kind, name)` from `../support/host-docker.ts` — checks the real host daemon
    that the disposable integration daemon exposes
  - `buildNames(agentId)` (same file, lines 99-113), whose `builder` field is
    `nono-paseo-<first-16-hex-of-sha256(agentId)>-builder` — the exact container name the
    plugin provisions, independently recomputed here
  - From Task 01: `provisionDockerBuilderOnInspectOrList(matched, context)` triggering on
    `container-inspect` naming the Docker builder and on `container-list`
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
  - A recorded finding, in the commit message body (Step 5), of exactly one of:
    (a) `docker buildx ls` reaches the Docker builder by inspecting it, so the inspect
    trigger covers it and no fallback was needed; or (b) it reaches the builder only by
    creating an exec in it, so the Step 6 fallback was implemented.
  - If (b): the provisioning step additionally triggers on `exec-create` naming the Docker
    builder, renamed to `provisionDockerBuilderOnInspectListOrExecCreate` (the file name
    `provision-docker-builder-on-request.ts` is unchanged), with the inspect-identical
    failure contract (500 reply, same message).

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
  the decisive test of the spec's expectation that buildx inspects the builder container by
  name before connecting (the path `buildx build` uses). The host-daemon assertion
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

Outcome A — suite passes: the finding is (a). `docker buildx ls` reached the builder
through the existing inspect trigger (the buildx-first agent ran nothing before
`docker buildx ls`, yet the host daemon has its builder afterwards). Skip Step 6 entirely
and continue to Step 5 with finding (a).

Outcome B — the suite fails inside `assertBuilderVisibleBeforeAnyBuild` specifically
because the buildx-first agent's builder was never provisioned (the `docker buildx ls`
output does not contain the builder name, or the host daemon lacks the builder, or the
command itself fails naming the missing builder container): the finding is (b). Execute
Step 6, then repeat Step 4's commands. If the suite instead fails for an unrelated reason
(registry/network/AppArmor prerequisites in `docs/TESTING.md`), fix the environment or
report the exact command and exit code; do not execute Step 6 on an unrelated failure.

- [ ] **Step 5: Commit the integration proof**

Commit this step only after Step 4 passed (Outcome A), or after Step 6 completed and its
repeated Step 4 passed (Outcome B). The finding sentence in the second `-m` must match
what actually happened; use exactly one of the two variants below.

Outcome A (Step 6 was skipped):

```bash
git add test/integration/scenarios/docker-builds.ts
git commit -m "test: prove the Docker builder is visible before the first build" -m "Finding: docker buildx ls reaches the Docker builder by inspecting it, so the inspect trigger covers it; no exec-create fallback was needed."
```

Outcome B (Step 6 committed the fallback first, in Step 6.2; this integration commit
follows it):

```bash
git add test/integration/scenarios/docker-builds.ts
git commit -m "test: prove the Docker builder is visible before the first build" -m "Finding: docker buildx ls reaches the Docker builder only by creating an exec in it, so provisioning also triggers on exec-create naming the Docker builder."
```

- [ ] **Step 6 (Outcome B only): Add the exec-create fallback — write failing tests first**

Skip this step entirely in Outcome A. In Outcome B, first append these two tests to
`test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
immediately after Task 01's test "a container list whose Docker builder cannot be prepared
still shows the daemon's containers without the Docker builder". No new imports are needed
(`send`, `startFixture`, `creations`, `fixture.builderName` are already used in the file;
`messageOf` is already imported):

```ts
test("creating an exec in the Docker builder by name before any inspect creates, records, and starts it", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(
    fixture,
    "POST",
    `/v1.56/containers/${fixture.builderName}/exec`,
    '{"Cmd":["true"]}',
  );
  assert.equal(reply.status, 201, reply.text);
  const id = fixture.resources.dockerBuilder();
  assert.ok(id !== null);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
  assert.equal(creations(fixture.daemon), 1);
});

test("creating an exec in the Docker builder that cannot be prepared is answered 500", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createStatus = 500;
  const reply = await send(
    fixture,
    "POST",
    `/v1.56/containers/${fixture.builderName}/exec`,
    '{"Cmd":["true"]}',
  );
  assert.equal(reply.status, 500);
  assert.match(
    messageOf(reply),
    /^nono-paseo: could not prepare the agent's Docker builder:/,
  );
});
```

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
Expected: FAIL. The first new test fails (the exec-create is refused because the builder is
not yet one of the agent's Docker objects, so nothing is recorded; `dockerBuilder()` is
`null`). The second new test fails (no 500 provisioning reply exists for exec-create yet).
The other tests in the file still pass.

- [ ] **Step 6.1 (Outcome B only): Extend the provisioning step to exec-create**

In `provision-docker-builder-on-request.ts`, make exactly these changes (the file name does
not change):

1. File-purpose comment: replace

```ts
/**
 * Provisions the agent's Docker builder before the request it triggered is decided or
 * forwarded: when buildx inspects it by name, and when the agent lists containers.
 */
```

with:

```ts
/**
 * Provisions the agent's Docker builder before the request it triggered is decided or
 * forwarded: when buildx inspects it by name, when the agent lists containers, and when
 * buildx creates an exec in it by name to connect (`docker buildx ls` reaches the builder
 * only by exec-create).
 */
```

2. Function doc comment: after the sentence "A container list is the other moment an agent
looks for its Docker builder (`docker ps`), so it provisions too; before provisioning the
container does not exist and a list legitimately shows nothing.", add:

```ts
 * Creating an exec in the Docker builder by name triggers the same strict provisioning as
 * the inspect: `docker buildx ls` connects by exec-create without a preceding inspect on
 * some paths, and the exec cannot proceed until the builder exists and runs.
```

and in the failure paragraph replace "On a container inspect naming the Docker builder,
returns the 500 reply when provisioning fails (also logged)." with "On a container inspect
or an exec-create naming the Docker builder, returns the 500 reply when provisioning fails
(also logged)."

3. Rename the function and widen the strict branch. Replace the signature and the guard:

```ts
export async function provisionDockerBuilderOnInspectOrList(
```

```ts
export async function provisionDockerBuilderOnInspectListOrExecCreate(
```

and replace:

```ts
  if (routeName !== "container-inspect") return null;
```

with:

```ts
  if (routeName !== "container-inspect" && routeName !== "exec-create") return null;
```

`targetContainerReference` is valid for `exec-create` too (`POST /containers/{container}/exec`
names the container in the path), and the existing name comparison against
`context.dockerBuilder.name` keeps the trigger scoped to the agent's own Docker builder. The
list branch, the failure message helper, and all other code are unchanged.

4. In `http-request-relay.ts`, replace the import (line 28) and call (line 48) names:
`provisionDockerBuilderOnInspectOrList` → `provisionDockerBuilderOnInspectListOrExecCreate`
(import path `./provision-docker-builder-on-request.ts` unchanged).

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`
Expected: PASS (all tests, including the two new exec-create tests and Task 01's list tests).

Run: `pnpm run typecheck`
Expected: PASS.

Run: `pnpm run format`
Expected: completes. Then `pnpm run format:check`, expected PASS.

- [ ] **Step 6.2 (Outcome B only): Commit the fallback, then re-run the gate**

```bash
git add src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts src/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts
git commit -m "feat: provision the Docker builder on exec-create by name"
```

Then repeat Step 4 (`pnpm run typecheck`, `pnpm build`, `pnpm test:integration`).
Expected: PASS, with the finding now (b). Continue to Step 5 (with the (b) finding
sentence) only after this pass.

## Acceptance checks

- On a fresh agent whose first Docker command is `docker ps -a`, the listing contains the
  builder container name and the host daemon has that container (Task 01's list trigger,
  end to end through a real sandboxed agent).
- On a separate fresh agent whose first Docker command is `docker buildx ls`, the builder
  list contains the builder container name and the host daemon has that container.
- The traversal finding is recorded in the integration commit message body, word for word
  one of the two sentences in Step 5, and matches whether Step 6 ran.
- In Outcome B only: exec-create naming the Docker builder provisions it (201 after
  create/record/start) and answers the same 500 message when preparation fails; the
  function is named `provisionDockerBuilderOnInspectListOrExecCreate`.
- The rest of `scenarioDockerBuilds` is unchanged and still passes (builds, insecure-build
  bound, daemon-BuildKit refusal, failed-provisioning reporting, idle stop/restart,
  archive removal).
