import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const INTEGRATION_DIR = fileURLToPath(new URL("..", import.meta.url));
export const REPOSITORY_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
export const FIXTURES_DIR = join(INTEGRATION_DIR, "fixtures");
export const DIST_DIR = join(REPOSITORY_ROOT, "dist");

export const DAEMON_PORT = 6767;
export const PASEO_HOME_VARIABLE = "PASEO_HOME";
/**
 * The disposable daemon's Paseo home, deliberately outside the workspace, `/tmp`, and every
 * effective pack grant. Configuration, CLI `--home`, logs, and cleanup all use this path.
 */
export const PASEO_HOME = "/home/paseo/.paseo";
/** The unprivileged fixture user's home directory. */
export const USER_HOME = "/home/paseo";
/** The generated OpenCode runtime directory beneath the Paseo home. */
export const GENERATED_OPEN_CODE_RUNTIME_DIRECTORY = join(PASEO_HOME, "runtime", "opencode");
export const DAEMON_CONFIG = JSON.stringify({
  version: 1,
  pluginsEnabled: true,
  daemon: { mcp: { injectIntoAgents: true } },
});

export const FIXTURE_MODEL_PORT = 45123;
export const WORKTREE = "/work/worktrees/agent";
export const DENIED_HOME = "/home/paseo/denied-home.txt";
export const DENIED_SIBLING = "/work/sibling/denied-sibling.txt";
export const HOME_LINK = `${WORKTREE}/home-link.txt`;
export const TMP_LINK = `${WORKTREE}/tmp-link.txt`;
export const PROVIDER = "opencode/fixture/scripted";
export const V2_BRIDGE_PACKAGE = /^paseo-v2-[0-9a-f]{64}$/;
export const TURN_TIMEOUT_MS = 180_000;
export const PROCESS_TIMEOUT_MS = 30_000;

/**
 * Paseo's generated bridge tools that the current scripted turn must offer to the model.
 * These names were observed from the pinned Paseo 0.18.2 bridge; requiring several keeps the
 * assertion about bridge registration rather than a single incidental tool name.
 */
export const REQUIRED_BRIDGE_TOOLS = [
  "paseo_create_agent",
  "paseo_send_agent_prompt",
  "paseo_create_terminal",
] as const;
