import type { BuildxBuilderDefinition } from "./docker-builder/buildx-builder-definition.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * What Docker access gives one launch of an agent: its Docker daemon proxy socket and, when
 * written, its buildx builder definition.
 */

/** What Docker access gives one launch of an agent. */
export interface AgentLaunchDockerAccess {
  /** The agent's Docker daemon proxy socket. */
  readonly socketPath: UnixSocketPath;
  /** The agent's buildx builder definition; `null` when `docker buildx create` failed. */
  readonly buildx: BuildxBuilderDefinition | null;
}
