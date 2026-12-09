import { test, type TestContext } from "node:test";
import { createAgent } from "./support/agents.ts";
import { startContainer } from "./support/container.ts";
import { collectDiagnostics } from "./support/diagnostics.ts";
import { createEnvironment } from "./support/environment.ts";
import type { Environment } from "./support/types.ts";
import { scenarioAllowedWorktree } from "./scenarios/allowed-worktree.ts";
import { scenarioDeniedPaths } from "./scenarios/denied-paths.ts";
import { scenarioNonoServer } from "./scenarios/nono-server.ts";
import { scenarioGeneratedBridge } from "./scenarios/bridge.ts";
import { scenarioGeneratedBridgeIntegrity } from "./scenarios/bridge-integrity.ts";
import { scenarioReopen } from "./scenarios/reopen.ts";
import { scenarioMissingPack } from "./scenarios/missing-pack.ts";
import { scenarioDisableEnable } from "./scenarios/disable-enable.ts";
import { scenarioTeardown } from "./scenarios/teardown.ts";

test(
  "profile application through real Paseo, nono, and OpenCode",
  { timeout: 20 * 60_000 },
  async (t) => {
    const handle = await startContainer(t);
    try {
      const environment = await createEnvironment(t, handle);
      await runSuite(t, environment);
    } catch (error) {
      t.diagnostic(await collectDiagnostics(handle));
      throw error;
    }
  },
);

async function runSuite(t: TestContext, environment: Environment): Promise<void> {
  const marker = "enabled-agent";
  const agent = await createAgent(environment, marker, "profile application integration");
  await runStep(t, "opening an OpenCode agent applies the official profile", () =>
    scenarioAllowedWorktree(t, environment, agent));
  await runStep(t, "denied paths outside the workspace stay denied", () =>
    scenarioDeniedPaths(t, environment, agent));
  await runStep(t, "Paseo launches the dedicated OpenCode server through nono", () =>
    scenarioNonoServer(t, environment, agent, marker));
  await runStep(t, "the generated Paseo OpenCode bridge loads inside the sandbox", () =>
    scenarioGeneratedBridge(t, environment, agent, marker));
  await runStep(t, "the generated bridge asset is readable but not writable", () =>
    scenarioGeneratedBridgeIntegrity(t, environment, agent, marker));
  await runStep(t, "reopening an agent preserves filesystem restrictions", () =>
    scenarioReopen(t, environment, agent, marker));
  await runStep(t, "a missing official pack prevents an OpenCode launch", () =>
    scenarioMissingPack(t, environment, agent));
  await runStep(t, "disabling the plugin removes profile application and re-enabling restores it", () =>
    scenarioDisableEnable(t, environment));
  await runStep(t, "agents and the disposable daemon stop cleanly", () =>
    scenarioTeardown(t, environment));
}

async function runStep(
  t: TestContext,
  name: string,
  action: () => Promise<void>,
): Promise<void> {
  let failure: unknown = null;
  await t.test(name, async () => {
    try {
      await action();
    } catch (error) {
      failure = error;
      throw error;
    }
  });
  if (failure !== null) throw new Error(`Subtest failed: ${name}`, { cause: failure });
}
