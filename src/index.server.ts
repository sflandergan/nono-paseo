import type { PluginServerContribution } from "@getpaseo/plugin/server";
import { agentIdFrom } from "./runtime-security/agent-id.ts";
import { isSupportedProvider } from "./runtime-security/supported-provider.ts";
import { createDockerAccess } from "./runtime-security/docker-access/docker-access.ts";
import type { DockerAccessLogger } from "./runtime-security/docker-access/docker-access-logger.ts";
import { applyProfile } from "./runtime-security/profile-application/apply-profile.ts";

const consoleLogger: DockerAccessLogger = {
  warn: (message) => console.warn(message),
};

/**
 * Paseo server contribution that routes openings of a supported provider through nono and gives
 * each such agent its Docker daemon proxy. There is deliberately no close hook: a proxy listens
 * until its agent is archived. The returned cleanup unregisters both hooks, closes every proxy
 * listener, and waits for the plugin-start clean-up; agent Docker objects are kept.
 */
const contribution: PluginServerContribution = (server) => {
  const dockerAccess = createDockerAccess({ logger: consoleLogger });
  const removeHooks = [
    server.addHook("agent.open.before", async ({ request }, context) => {
      if (!isSupportedProvider(request)) return request;
      const dockerDaemonProxySocket = await dockerAccess.openAgent(
        agentIdFrom(request.agentId),
        context,
      );
      return applyProfile(request, context, { dockerDaemonProxySocket });
    }),
    server.addHook("agent.archive.after", ({ agent }, context) =>
      dockerAccess.archiveAgent(agentIdFrom(agent.id), context),
    ),
  ];
  return async () => {
    for (const removeHook of removeHooks) removeHook();
    await dockerAccess.shutdown();
  };
};

export default contribution;
