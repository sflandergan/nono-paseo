import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { containerPathExists, escapeRegExp } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE } from "../support/fixture-worktree.ts";
import { findAgentServer, findNonoParent } from "../support/opencode-server-processes.ts";
import { PASEO_HOME } from "../support/paseo-daemon.ts";

/** Confirms the dedicated OpenCode server is an `opencode serve` descendant of nono. */
export async function scenarioNonoServer(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const server = await findAgentServer(environment.container, marker, agent.id);
  assert.ok(server.exe.endsWith("/.opencode/bin/opencode"), `unexpected executable ${server.exe}`);
  assert.ok(server.cmdline.includes("serve"), "the process is not an OpenCode server");
  assert.equal(server.hasNonoAncestor, true, "the dedicated OpenCode server has no nono ancestor");
  const nono = findNonoParent(server);
  assert.ok(nono, "the dedicated OpenCode server has no nono parent");
  assert.match(nono.cmd, /--profile nolabs-ai\/opencode/);
  assert.equal(
    await containerPathExists(
      environment.container,
      `${PASEO_HOME}/nono-paseo/profiles/opencode-playwright.json`,
    ),
    false,
    "a Linux opening wrote the macOS-only OpenCode Playwright profile",
  );
  assert.match(nono.cmd, new RegExp(`--workdir ${escapeRegExp(WORKTREE)}`));
  assert.match(nono.cmd, new RegExp(`--allow ${escapeRegExp(WORKTREE)}`));
  assert.match(nono.cmd, /--allow \/tmp/);
  t.diagnostic(
    `dedicated server ancestry: ${JSON.stringify({
      serverPid: server.pid,
      serverExe: server.exe,
      agentId: server.agentId,
      marker: server.marker,
      nonoPid: nono.pid,
      nonoExe: nono.exe,
      nonoCommand: nono.cmd,
    })}`,
  );
}
