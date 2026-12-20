import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { execInContainer, readContainerFile } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { GITHUB_CLI_CONFIGURATION_DIRECTORY, uniqueName } from "../support/fixture-worktree.ts";
import { findAgentServer, findNonoParent } from "../support/opencode-server-processes.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

/** The GitHub CLI configuration files the sandboxed agent may read but not change. */
const CONFIG_PATH = `${GITHUB_CLI_CONFIGURATION_DIRECTORY}/config.yml`;
const HOSTS_PATH = `${GITHUB_CLI_CONFIGURATION_DIRECTORY}/hosts.yml`;
const MOVED_DIRECTORY = `${GITHUB_CLI_CONFIGURATION_DIRECTORY}.moved-by-integration`;

/**
 * Proves a sandboxed turn reads the host GitHub CLI configuration (the seeded token and
 * `git_protocol`) through the read-only launch grant while `gh config set` is refused and leaves
 * the host files unchanged, and that an agent still opens without the grant when the
 * configuration directory is absent.
 */
export async function scenarioGitHubCliConfiguration(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const configBefore = await readContainerFile(environment.container, CONFIG_PATH);
  const hostsBefore = await readContainerFile(environment.container, HOSTS_PATH);
  const expectedToken = seededToken(hostsBefore);
  const calls = await runScriptedTurn(environment, agent, uniqueName("gh-config"), {
    authToken: "gh auth token",
    configValue: "gh config get git_protocol",
    changeConfig: "gh config set git_protocol ssh",
  });

  assertSuccess(calls.authToken);
  assert.ok(
    calls.authToken.output.includes(expectedToken),
    `gh auth token did not print the seeded token: ${calls.authToken.output}`,
  );
  assertSuccess(calls.configValue);
  assert.equal(calls.configValue.output.trim(), "https");
  assert.notEqual(
    calls.changeConfig.exitCode,
    0,
    "gh config set succeeded inside a read-only directory",
  );
  assert.match(calls.changeConfig.output, /permission denied|operation not permitted/i);
  assert.deepEqual(await readContainerFile(environment.container, CONFIG_PATH), configBefore);
  assert.deepEqual(await readContainerFile(environment.container, HOSTS_PATH), hostsBefore);
  t.diagnostic(
    `GitHub CLI configuration turn: ${JSON.stringify({
      authTokenExitCode: calls.authToken.exitCode,
      configValueExitCode: calls.configValue.exitCode,
      changeConfigExitCode: calls.changeConfig.exitCode,
      changeConfigOutput: calls.changeConfig.output.slice(0, 300),
    })}`,
  );

  await assertOpeningWithoutGitHubCliConfiguration(t, environment);
}

function seededToken(hosts: Buffer): string {
  const token = /oauth_token:\s*(\S+)/.exec(hosts.toString("utf8"))?.[1];
  assert.ok(token, "the seeded hosts.yml holds no oauth_token");
  return token;
}

async function assertOpeningWithoutGitHubCliConfiguration(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const moved = await execInContainer(environment.container, [
    "mv",
    GITHUB_CLI_CONFIGURATION_DIRECTORY,
    MOVED_DIRECTORY,
  ]);
  assert.equal(
    moved.exitCode,
    0,
    `could not move the GitHub CLI configuration aside: ${moved.stderr}`,
  );
  try {
    const marker = uniqueName("gh-missing");
    const agent = await createAgent(environment, marker, "no GitHub CLI configuration directory");
    try {
      const server = await findAgentServer(environment.container, marker, agent.id);
      const nono = findNonoParent(server);
      assert.ok(nono, "the dedicated OpenCode server has no nono parent");
      assert.equal(
        nono.cmd.split(" ").includes(GITHUB_CLI_CONFIGURATION_DIRECTORY),
        false,
        `the launch grants a missing GitHub CLI configuration directory: ${nono.cmd}`,
      );
      t.diagnostic(`launch without a GitHub CLI configuration directory: ${nono.cmd}`);
    } finally {
      await archiveAgent(environment, agent.id);
    }
  } finally {
    const restored = await execInContainer(environment.container, [
      "mv",
      MOVED_DIRECTORY,
      GITHUB_CLI_CONFIGURATION_DIRECTORY,
    ]);
    assert.equal(
      restored.exitCode,
      0,
      `could not restore the GitHub CLI configuration: ${restored.stderr}`,
    );
  }
}
