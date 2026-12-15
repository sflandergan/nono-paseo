import type { PluginHookContext } from "@getpaseo/plugin/server";
import type { AgentId } from "../agent-id.ts";
import { describeError } from "../error-description.ts";
import type { AgentDockerObjectsFiles } from "./agent-docker-objects-file.ts";
import type { AgentDockerObjectsRemoval } from "./agent-docker-objects-removal.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";

/**
 * The plugin-start clean-up that removes archived and missing agents' Docker objects.
 */

/** The plugin-start clean-up of archived and missing agents' Docker objects. */
export interface ArchivedAgentCleanUp {
  /** Starts the clean-up on the first call; later calls do nothing. */
  start(context: PluginHookContext): void;
  /** Resolves when the started clean-up finishes; resolves immediately when none started. */
  finish(): Promise<void>;
}

/** What the plugin-start clean-up needs from the plugin process. */
export interface ArchivedAgentCleanUpDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /**
   * Returns the shared files that keep agents' Docker objects, resolving the Paseo home on first
   * call; a rejection is not cached.
   */
  readonly agentDockerObjectsFilesOnce: () => Promise<AgentDockerObjectsFiles>;
  /** Removes an archived agent's Docker objects from the daemon. */
  readonly removal: AgentDockerObjectsRemoval;
}

/**
 * Creates the plugin-start clean-up of archived and missing agents' Docker objects.
 *
 * The first call starts the clean-up in the background; the clean-up's failure is reported, never
 * thrown.
 */
export function createArchivedAgentCleanUp(
  deps: ArchivedAgentCleanUpDependencies,
): ArchivedAgentCleanUp {
  let running: Promise<void> | null = null;
  function start(context: PluginHookContext): void {
    running ??= cleanUpArchivedAgents(context, deps).catch((error: unknown) => {
      deps.logger.warn(
        `nono-paseo: the clean-up of agents' Docker objects failed: ${describeError(error)}`,
      );
    });
  }
  return {
    start,
    async finish() {
      await running;
    },
  };
}

/** Removes the Docker objects of archived and missing agents; started by the first hook. */
async function cleanUpArchivedAgents(
  context: PluginHookContext,
  deps: ArchivedAgentCleanUpDependencies,
): Promise<void> {
  const files = await deps.agentDockerObjectsFilesOnce();
  for (const agentId of await files.agentsWithFiles()) {
    if (await isArchivedOrMissing(agentId, context, deps.logger))
      await deps.removal.remove(agentId);
  }
}

async function isArchivedOrMissing(
  agentId: AgentId,
  context: PluginHookContext,
  logger: DockerAccessLogger,
): Promise<boolean> {
  try {
    const result = await context.paseo.agents.ref(agentId).refresh();
    return result === null || Boolean(result.agent.archivedAt);
  } catch (error) {
    logger.warn(
      `nono-paseo: could not check agent "${agentId}" for Docker object cleanup (${describeError(error)}); keeping its Docker objects`,
    );
    return false;
  }
}
