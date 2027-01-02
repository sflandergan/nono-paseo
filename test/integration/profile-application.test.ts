import { test, type TestContext } from "node:test";
import { createAgent } from "./support/agents.ts";
import { collectContainerFailureDiagnostics } from "./support/container-failure-diagnostics.ts";
import { startContainer } from "./support/container.ts";
import { createEnvironment, type Environment } from "./support/environment.ts";
import { scenarioAllowedWorktree } from "./scenarios/allowed-worktree.ts";
import { scenarioLinkedWorktreeGit } from "./scenarios/linked-worktree-git.ts";
import { scenarioLinkedWorktreeGitOperations } from "./scenarios/linked-worktree-git-operations.ts";
import { scenarioDeniedPaths } from "./scenarios/denied-paths.ts";
import { scenarioDockerAccess } from "./scenarios/docker-access.ts";
import { scenarioDockerBuilds } from "./scenarios/docker-builds.ts";
import { scenarioDockerCompose } from "./scenarios/docker-compose.ts";
import { scenarioDockerLocalBuildBases } from "./scenarios/docker-local-build-bases.ts";
import { scenarioDockerWorkspaceMounts } from "./scenarios/docker-workspace-mounts.ts";
import { scenarioNonoServer } from "./scenarios/nono-server.ts";
import { scenarioOpenCodePlaywrightProfile } from "./scenarios/opencode-playwright-profile.ts";
import { scenarioPaseoOpenCodePluginLoads } from "./scenarios/paseo-plugin-loads.ts";
import { scenarioPaseoOpenCodePluginReadOnly } from "./scenarios/paseo-plugin-read-only.ts";
import { scenarioGitHubCliConfiguration } from "./scenarios/github-cli-configuration.ts";
import { scenarioReopen } from "./scenarios/reopen.ts";
import { scenarioMissingNonoPack } from "./scenarios/missing-nono-pack.ts";
import { scenarioDisableEnable } from "./scenarios/disable-enable.ts";
import { scenarioTeardown } from "./scenarios/teardown.ts";

// Runs the integration suite's profile application scenarios through real Paseo, nono, and
// OpenCode in the disposable container.

test(
  "profile application through real Paseo, nono, and OpenCode",
  { timeout: 20 * 60_000 },
  async (t) => {
    const handle = await startContainer(t);
    try {
      const environment = await createEnvironment(t, handle);
      await runSuite(t, environment);
    } catch (error) {
      t.diagnostic(await collectContainerFailureDiagnostics(handle));
      throw error;
    }
  },
);

async function runSuite(t: TestContext, environment: Environment): Promise<void> {
  const marker = "enabled-agent";
  const agent = await createAgent(environment, marker, "profile application integration");
  await runStep(t, "opening an OpenCode agent applies the official profile", () =>
    scenarioAllowedWorktree(t, environment, agent),
  );
  await runStep(t, "a linked worktree agent can add and commit, and git status succeeds", () =>
    scenarioLinkedWorktreeGit(t, environment, agent),
  );
  await runStep(t, "a linked worktree agent can branch, stash, tag, reset, merge, and rebase", () =>
    scenarioLinkedWorktreeGitOperations(environment, agent),
  );
  await runStep(t, "denied paths outside the workspace stay denied", () =>
    scenarioDeniedPaths(t, environment, agent),
  );
  await runStep(
    t,
    "an OpenCode agent on Linux runs under the official OpenCode profile and no OpenCode Playwright profile is written",
    () => scenarioNonoServer(t, environment, agent, marker),
  );
  await runStep(t, "nono loads the OpenCode Playwright profile written for macOS agents", () =>
    scenarioOpenCodePlaywrightProfile(environment),
  );
  await runStep(t, "the Paseo OpenCode plugin loads inside the sandbox", () =>
    scenarioPaseoOpenCodePluginLoads(t, environment, agent, marker),
  );
  await runStep(t, "the Paseo OpenCode plugin asset is readable but not writable", () =>
    scenarioPaseoOpenCodePluginReadOnly(t, environment, agent, marker),
  );
  await runStep(
    t,
    "a sandboxed agent reads the host GitHub CLI configuration and cannot change it",
    () => scenarioGitHubCliConfiguration(t, environment, agent),
  );
  await runStep(t, "reopening an agent preserves filesystem restrictions", () =>
    scenarioReopen(t, environment, agent, marker),
  );
  await runStep(t, "a sandboxed agent uses Docker without host access", () =>
    scenarioDockerAccess(t, environment),
  );
  await runStep(t, "a sandboxed agent builds images with BuildKit through its Docker builder", () =>
    scenarioDockerBuilds(t, environment),
  );
  await runStep(t, "a sandboxed agent builds images from images in the host's Docker daemon", () =>
    scenarioDockerLocalBuildBases(t, environment),
  );
  await runStep(
    t,
    "a sandboxed agent runs a Docker Compose project through its Docker daemon proxy",
    () => scenarioDockerCompose(t, environment),
  );
  await runStep(t, "a sandboxed agent mounts its workspace directory into containers", () =>
    scenarioDockerWorkspaceMounts(t, environment),
  );
  await runStep(
    t,
    "a missing official OpenCode pack refuses the opening until the user pulls it",
    () => scenarioMissingNonoPack(t, environment, agent),
  );
  await runStep(
    t,
    "disabling the plugin removes profile application and re-enabling restores it",
    () => scenarioDisableEnable(t, environment),
  );
  await runStep(t, "agents and the disposable daemon stop cleanly", () =>
    scenarioTeardown(t, environment),
  );
}

async function runStep(t: TestContext, name: string, action: () => Promise<void>): Promise<void> {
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
