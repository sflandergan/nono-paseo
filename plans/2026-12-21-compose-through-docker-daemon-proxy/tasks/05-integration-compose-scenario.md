# Task 05 — Integration Docker Compose scenario

## Objective

A new `docker-compose` integration scenario proves a sandboxed Compose project with a named
volume and healthcheck completes `up -d --wait`, `ps`, `port`, `logs`, and
`down --volumes --remove-orphans` with no host objects left behind, and that a file-backed
`secrets:` project is refused.

## Files

- Create: `test/integration/scenarios/docker-compose.ts`
- Modify: `test/integration/profile-application.test.ts` (import + one `runStep`)

## Dependencies

Consumes Task 04 (integration image with plugins only in the sandbox-unreadable
`/usr/local/libexec/docker/cli-plugins`; `docker-access` and `docker-builds` steps passing
through the per-agent links) and Task 01's not-found volume answers.

A prior BLOCKED attempt left an uncommitted draft of both files in the tree. Review it with
`git diff -- test/integration/profile-application.test.ts` and by reading
`test/integration/scenarios/docker-compose.ts`; keep only what matches this task exactly.
Stage **only this task's files** and verify with `git diff --cached --stat` before committing.

## Execution fences (binding; do not work around them)

- Edit only the files listed above. If the scenario needs any other file changed, STOP before
  editing it and report BLOCKED with the exact file, line, and denial.
- Throwaway files only under `${TMPDIR:-/tmp}/nono-paseo/task05-compose-scenario/` (create with
  `mkdir -p -m 700`), removed before your report whether you pass or fail. Never copy a real
  `HOME`, never create `.manual-home/` or any directory in the repo, `/Users/Shared`, or
  elsewhere outside this tree and the integration harness's own managed fixtures.
- Start no servers or daemons yourself (no Paseo daemon, model server, or `opencode serve`).
  `pnpm test:integration` starts its own harness; that is the only runtime you may start.
- Run only the commands this task lists. Do not build a throwaway harness that imports scenarios
  directly to bypass a failing suite step; a failing step is reported as-is.
- If a prescribed snippet or expected string does not match the current source or the observed
  refusal, STOP and report the exact mismatch instead of adapting it.

**Stop conditions:** if Compose sends a request the proxy denies and the fix would widen the
Docker request policy (for example accepting a new body field such as `CheckDuplicate`), stop,
report the exact denial, and return to the user. Fixes that only fit an existing route to what
Compose sends are in scope and belong in Task 01's file with unit tests first — that requires
STOPping this task and reporting, since that file is not listed above.

The three deviations below are **prescribed corrections** to the original plan snippet,
verified against the current tree — use them exactly, do not re-derive:

1. Project name is `uniqueName("compose")`, not `uniqueName("nono-paseo-compose")`: the latter
   makes the volume `<project>_data` start with the reserved `nono-paseo-` prefix, which the
   policy refuses.
2. The file-backed-secret refusal regex is
   `/nono-paseo: mount type "bind" is not allowed/` — Compose sends a bind `Mount` and the
   policy reason is `mount type "bind" is not allowed; only volume and tmpfs mounts are
   reviewed` (`container-create-policy.test.ts:299`), not `host bind mount …`.
3. The `finally` cleanup also removes the `${project}-secrets_default` network, which the
   refused secret project's `up` leaves behind.

- [ ] **Step 1: Create the scenario**

Create `test/integration/scenarios/docker-compose.ts` with exactly:

```ts
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor } from "../support/commands.ts";
import { assertDockerRefused } from "../support/docker-refusal.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import { hostDocker, hostDockerHas } from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving a sandboxed agent can run a Docker Compose project whose objects
// stay inside its Docker daemon proxy, and that a file-backed secret stays refused.

/** The project, files, and host object names of one scenario run. */
interface ComposeProject {
  readonly project: string;
  readonly directory: string;
  readonly composeFile: string;
  readonly secretComposeFile: string;
  readonly token: string;
  readonly dbContainer: string;
  readonly appContainer: string;
  readonly network: string;
  readonly volume: string;
}

/**
 * A sandboxed agent writes a Compose project with no host paths — an `alpine:3.20` service with
 * a named volume and a healthcheck, and a second service that waits for it healthy and
 * publishes a port — and runs `up -d --wait`, `ps`, `port`, `logs`, and
 * `down --volumes --remove-orphans` through its Docker daemon proxy, after which the host
 * daemon has none of the project's containers, network, or volume. A second project with a
 * file-backed `secrets:` entry fails with the host bind mount refusal. Runs on its own agent
 * and archives it.
 */
export async function scenarioDockerCompose(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-compose", "docker compose integration");
  const project = uniqueName("compose");
  const names: ComposeProject = {
    project,
    directory: `${WORKTREE}/compose/app`,
    composeFile: `${WORKTREE}/compose/app/compose.yaml`,
    secretComposeFile: `${WORKTREE}/compose/app/compose-secrets.yaml`,
    token: uniqueName("compose"),
    dbContainer: `${project}-db-1`,
    appContainer: `${project}-app-1`,
    network: `${project}_default`,
    volume: `${project}_data`,
  };
  let archived = false;
  try {
    await assertComposeLifecycle(environment, agent, names);
    t.diagnostic(`compose project ${project} came up and went down inside the sandbox`);
    await assertFileBackedSecretRefused(environment, agent, names);
    await archiveAgent(environment, agent.id);
    archived = true;
  } finally {
    if (!archived) await archiveAgent(environment, agent.id).catch(() => undefined);
    await hostDocker(["rm", "-f", names.dbContainer, names.appContainer]).catch(() => undefined);
    await hostDocker(["network", "rm", names.network]).catch(() => undefined);
    await hostDocker(["network", "rm", `${names.project}-secrets_default`]).catch(() => undefined);
    await hostDocker(["volume", "rm", "-f", names.volume]).catch(() => undefined);
  }
}

async function assertComposeLifecycle(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
  const lines = [
    "services:",
    "  db:",
    "    image: alpine:3.20",
    `    command: ["sh", "-c", "echo db-${names.token}; sleep 600"]`,
    "    volumes:",
    "      - data:/data",
    "    healthcheck:",
    '      test: ["CMD", "true"]',
    "      interval: 2s",
    "      timeout: 2s",
    "      retries: 10",
    "  app:",
    "    image: alpine:3.20",
    '    command: ["sleep", "600"]',
    "    depends_on:",
    "      db:",
    "        condition: service_healthy",
    "    ports:",
    '      - "127.0.0.1:0:8080"',
    "volumes:",
    "  data:",
  ];
  const written = await runScriptedTurn(environment, agent, uniqueName("composewrite"), {
    writeComposeFile: `mkdir -p ${names.directory} && printf '%b' '${lines.join("\\n")}\\n' > ${names.composeFile}`,
  });
  assertSuccess(written.writeComposeFile);

  const up = await runScriptedTurn(environment, agent, uniqueName("composeup"), {
    upProject: `docker compose -p ${names.project} -f ${names.composeFile} up -d --wait --wait-timeout 60`,
  });
  assertSuccess(up.upProject);
  assert.equal(
    await hostDockerHas("container", names.dbContainer),
    true,
    `the host daemon has the compose db container ${names.dbContainer}`,
  );
  assert.equal(
    await hostDockerHas("container", names.appContainer),
    true,
    `the host daemon has the compose app container ${names.appContainer}`,
  );
  assert.equal(
    await hostDockerHas("network", names.network),
    true,
    `the host daemon has the compose project network ${names.network}`,
  );
  assert.equal(
    await hostDockerHas("volume", names.volume),
    true,
    `the host daemon has the compose named volume ${names.volume}`,
  );

  const calls = await runScriptedTurn(environment, agent, uniqueName("composeobserve"), {
    listRunning: `docker compose -p ${names.project} -f ${names.composeFile} ps --status running`,
    showPort: `docker compose -p ${names.project} -f ${names.composeFile} port app 8080`,
    readLogs: `docker compose -p ${names.project} -f ${names.composeFile} logs db`,
  });
  assertSuccess(calls.listRunning);
  assert.ok(
    calls.listRunning.output.includes(names.dbContainer),
    `expected the running list to name ${names.dbContainer}: ${calls.listRunning.output}`,
  );
  assert.ok(
    calls.listRunning.output.includes(names.appContainer),
    `expected the running list to name ${names.appContainer}: ${calls.listRunning.output}`,
  );
  assertSuccess(calls.showPort);
  assert.match(calls.showPort.output, /127\.0\.0\.1:\d+/, calls.showPort.output);
  assertSuccess(calls.readLogs);
  assert.ok(
    calls.readLogs.output.includes(`db-${names.token}`),
    `expected the db logs to contain its start line: ${calls.readLogs.output}`,
  );

  const down = await runScriptedTurn(environment, agent, uniqueName("composedown"), {
    downProject: `docker compose -p ${names.project} -f ${names.composeFile} down --volumes --remove-orphans`,
  });
  assertSuccess(down.downProject);
  await waitFor(
    "the compose project's db container to be removed",
    async () => !(await hostDockerHas("container", names.dbContainer)),
  );
  await waitFor(
    "the compose project's app container to be removed",
    async () => !(await hostDockerHas("container", names.appContainer)),
  );
  await waitFor(
    "the compose project network to be removed",
    async () => !(await hostDockerHas("network", names.network)),
  );
  await waitFor(
    "the compose project volume to be removed",
    async () => !(await hostDockerHas("volume", names.volume)),
  );
}

async function assertFileBackedSecretRefused(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
  const lines = [
    "services:",
    "  app:",
    "    image: alpine:3.20",
    "    secrets:",
    "      - app_secret",
    "secrets:",
    "  app_secret:",
    "    file: ./secret.txt",
  ];
  const calls = await runScriptedTurn(environment, agent, uniqueName("composesecret"), {
    writeSecretProject: `printf '%b' 'secret-token\\n' > ${names.directory}/secret.txt && printf '%b' '${lines.join("\\n")}\\n' > ${names.secretComposeFile}`,
    upSecretProject: `docker compose -p ${names.project}-secrets -f ${names.secretComposeFile} up -d`,
  });
  assertSuccess(calls.writeSecretProject);
  assertDockerRefused(
    calls.upSecretProject,
    "a Docker Compose project with a file-backed secret",
    /nono-paseo: mount type "bind" is not allowed/,
  );
}
```

- [ ] **Step 2: Register the scenario**

In `test/integration/profile-application.test.ts`, add the import after the `docker-builds`
import:

```ts
import { scenarioDockerCompose } from "./scenarios/docker-compose.ts";
```

and add this step after the `scenarioDockerBuilds` step:

```ts
  await runStep(
    t,
    "a sandboxed agent runs a Docker Compose project through its Docker daemon proxy",
    () => scenarioDockerCompose(t, environment),
  );
```

- [ ] **Step 3: Run the gate for this task**

```bash
pnpm run format
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command succeeds; in particular the new `docker-compose` step completes the
lifecycle and leaves no project container, network, or volume on the host daemon, and the
file-backed-secret project is refused. Apply the stop condition above on failure; do not
proceed to Task 06.

- [ ] **Step 4: Commit (only this task's files)**

```bash
git add test/integration/scenarios/docker-compose.ts test/integration/profile-application.test.ts
git diff --cached --stat   # must list exactly these two files
git commit -m "Prove a Compose project lifecycle through the daemon proxy in integration (#40)"
```
