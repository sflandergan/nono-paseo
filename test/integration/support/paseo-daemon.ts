export const DAEMON_PORT = 6767;
export const PASEO_HOME_VARIABLE = "PASEO_HOME";
/**
 * The disposable daemon's Paseo home, deliberately outside the workspace, `/tmp`, and every
 * effective pack grant. Configuration, CLI `--home`, logs, and cleanup all use this path.
 */
export const PASEO_HOME = "/home/paseo/.paseo";
/** The unprivileged fixture user's home directory. */
export const USER_HOME = "/home/paseo";
export const DAEMON_CONFIG = JSON.stringify({
  version: 1,
  pluginsEnabled: true,
  daemon: { mcp: { injectIntoAgents: true } },
});
