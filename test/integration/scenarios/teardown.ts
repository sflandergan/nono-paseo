import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { archiveAllAgents } from "../support/agents.ts";
import { execInContainer, stopModelServer, waitFor } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { waitForNoNonoServers, PROCESS_TIMEOUT_MS } from "../support/opencode-server-processes.ts";
import { PASEO_HOME } from "../support/paseo-daemon.ts";

/** Stops every agent and the disposable daemon, then proves no OpenCode, nono, or model process remains. */
export async function scenarioTeardown(t: TestContext, environment: Environment): Promise<void> {
  await archiveAllAgents(environment);
  await waitForNoNonoServers(environment.container, "all dedicated OpenCode servers to close");
  const stopped = await execInContainer(environment.container, [
    "timeout",
    "-k",
    "5",
    "30",
    "paseo",
    "daemon",
    "stop",
    "--home",
    PASEO_HOME,
  ]);
  assert.equal(stopped.exitCode, 0, `daemon stop failed: ${stopped.stderr}`);
  await waitFor(
    "the daemon and its OpenCode servers to exit",
    async () => {
      const processes = await execInContainer(environment.container, ["ps", "-eo", "args"]);
      const daemonIsRunning = /^node\b.*paseo daemon run/m.test(processes.stdout);
      return !daemonIsRunning && !/opencode serve|nono run/.test(processes.stdout);
    },
    PROCESS_TIMEOUT_MS,
  );
  await stopModelServer(environment.container);
  const processes = await execInContainer(environment.container, ["ps", "-eo", "args"]);
  assert.doesNotMatch(processes.stdout, /opencode serve|nono run|model-server\.mjs/);
  t.diagnostic(
    `teardown process tail: ${JSON.stringify(
      processes.stdout
        .split("\n")
        .filter((line) => /opencode|nono|model-server|paseo daemon/.test(line))
        .map((line) => line.slice(0, 200)),
    )}`,
  );
}
