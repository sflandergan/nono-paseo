import type { PluginServerContribution } from "@getpaseo/plugin/server";
import { agentIdFrom } from "./runtime-security/agent-id.ts";
import { hookDeadlineFrom } from "./runtime-security/hook-budget.ts";
import { isSupportedProvider } from "./runtime-security/supported-provider.ts";
import { createDockerAccess } from "./runtime-security/docker-access/docker-access.ts";
import { resolvePaseoHomeDirectory } from "./runtime-security/paseo-home.ts";
import type { PluginLogger } from "./runtime-security/plugin-logger.ts";
import { applyProfile } from "./runtime-security/profile-application/apply-profile.ts";
import { findNonoExecutable } from "./runtime-security/profile-application/nono-executable.ts";
import { prepareOpenCodeProfile } from "./runtime-security/profile-application/prepare-opencode-profile.ts";
import { resolveProfileScope } from "./runtime-security/profile-application/profile-scope.ts";

/**
 * The Paseo plugin server entrypoint: routes openings of a supported provider through nono and
 * Docker access, and returns the cleanup that unregisters both hooks and shuts Docker access down.
 */

/**
 * Paseo server contribution that routes openings of a supported provider through nono and gives
 * each such agent its Docker daemon proxy. There is deliberately no close hook: a proxy listens
 * until its agent is archived. The returned cleanup unregisters both hooks, closes every proxy
 * listener, and waits for the plugin-start clean-up; agent Docker objects are kept.
 */
const contribution: PluginServerContribution = (server) => {
  const consoleLogger: PluginLogger = {
    warn: (message) => console.warn(message),
  };
  const dockerAccess = createDockerAccess({ logger: consoleLogger });
  const removeHooks = [
    server.addHook("agent.open.before", async ({ request }, context) => {
      if (!isSupportedProvider(request)) return request;
      const deadline = hookDeadlineFrom();
      const agentId = agentIdFrom(request.agentId);
      const scope = await resolveProfileScope(request, context);
      const paseoHome = await resolvePaseoHomeDirectory();
      const nonoExecutable = await findNonoExecutable();
      const profile = await prepareOpenCodeProfile({
        nonoExecutable,
        paseoHome,
        signal: context.signal,
        deadline,
        logger: consoleLogger,
      });
      const docker = await dockerAccess.openAgent(agentId, context, deadline);
      const opening = await applyProfile(request, context, {
        docker,
        scope,
        nonoExecutable,
        profile,
      });
      if (docker !== null && opening.wrap !== undefined) {
        await dockerAccess.prepareMounts(agentId, scope, opening.wrap, {
          signal: context.signal,
          deadline,
        });
      }
      return opening;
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
