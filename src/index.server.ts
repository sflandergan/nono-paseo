import type { PluginServerContribution } from "@getpaseo/plugin/server";
import { createDockerAccess } from "./runtime-security/docker-access/docker-access.ts";

/**
 * Paseo server contribution that routes covered OpenCode openings through nono and gives each
 * covered agent its Docker proxy. There is deliberately no close hook: a proxy listens until its
 * agent is archived. The returned cleanup unregisters both hooks, closes every proxy listener, and
 * waits for the plugin-start sweep; agent Docker resources are kept.
 */
const contribution: PluginServerContribution = (server) => {
  const containerAccess = createDockerAccess();
  const removeHooks = [
    server.addHook("agent.open.before", (payload, context) => containerAccess.openBefore(payload, context)),
    server.addHook("agent.archive.after", (payload, context) => containerAccess.archiveAfter(payload, context)),
  ];
  return async () => {
    for (const removeHook of removeHooks) removeHook();
    await containerAccess.stopAll();
    await containerAccess.settle();
  };
};

export default contribution;
