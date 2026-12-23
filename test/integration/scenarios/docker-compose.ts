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
// stay inside its Docker daemon proxy, and that a secret file outside the workspace stays refused.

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
 * daemon has none of the project's containers, network, or volume. A second project whose
 * `secrets:` entry names a file outside the workspace directory fails with the host bind mount
 * refusal. Runs on its own agent and archives it.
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
    await assertOutsideSecretRefused(environment, agent, names);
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
  await writeComposeFile(environment, agent, names);
  await assertComposeUpCreatesProjectObjects(environment, agent, names);
  await assertComposeObservesRunningProject(environment, agent, names);
  await assertComposeDownRemovesProjectObjects(environment, agent, names);
}

function composeFileLines(names: ComposeProject): string[] {
  return [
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
}

async function writeComposeFile(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
  const lines = composeFileLines(names);
  const written = await runScriptedTurn(environment, agent, uniqueName("composewrite"), {
    writeComposeFile: `mkdir -p ${names.directory} && printf '%b' '${lines.join("\\n")}\\n' > ${names.composeFile}`,
  });
  assertSuccess(written.writeComposeFile);
}

async function assertComposeUpCreatesProjectObjects(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
  const up = await runScriptedTurn(environment, agent, uniqueName("composeup"), {
    upProject: `docker compose -p ${names.project} -f ${names.composeFile} up -d --wait --wait-timeout 60`,
  });
  assertSuccess(up.upProject);
  const objects: [string, string, string][] = [
    ["container", names.dbContainer, "compose db container"],
    ["container", names.appContainer, "compose app container"],
    ["network", names.network, "compose project network"],
    ["volume", names.volume, "compose named volume"],
  ];
  for (const [kind, name, description] of objects) {
    assert.equal(
      await hostDockerHas(kind, name),
      true,
      `the host daemon has the ${description} ${name}`,
    );
  }
}

async function assertComposeObservesRunningProject(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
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
}

async function assertComposeDownRemovesProjectObjects(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: ComposeProject,
): Promise<void> {
  const down = await runScriptedTurn(environment, agent, uniqueName("composedown"), {
    downProject: `docker compose -p ${names.project} -f ${names.composeFile} down --volumes --remove-orphans`,
  });
  assertSuccess(down.downProject);
  const objects: [string, string, string][] = [
    ["container", names.dbContainer, "the compose project's db container"],
    ["container", names.appContainer, "the compose project's app container"],
    ["network", names.network, "the compose project network"],
    ["volume", names.volume, "the compose project volume"],
  ];
  for (const [kind, name, description] of objects) {
    await waitFor(`${description} to be removed`, async () => !(await hostDockerHas(kind, name)));
  }
}

async function assertOutsideSecretRefused(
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
    "    file: /etc/hostname",
  ];
  const calls = await runScriptedTurn(environment, agent, uniqueName("composesecret"), {
    writeSecretProject: `printf '%b' '${lines.join("\\n")}\\n' > ${names.secretComposeFile}`,
    upSecretProject: `docker compose -p ${names.project}-secrets -f ${names.secretComposeFile} up -d`,
  });
  assertSuccess(calls.writeSecretProject);
  assertDockerRefused(
    calls.upSecretProject,
    "a Docker Compose project with a secret file outside the workspace directory",
    /nono-paseo: host bind mount "\/etc\/hostname" is not allowed: it resolves outside the workspace directory/,
  );
}
