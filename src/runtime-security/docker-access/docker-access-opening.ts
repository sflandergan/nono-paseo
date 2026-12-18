import type { BuildxBuilderDefinition } from "./docker-builder/buildx-builder-definition.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * What an opening with Docker access hands to the agent's launch.
 */

/** What an opening with Docker access gives the launch. */
export interface DockerAccessOpening {
  /** The agent's Docker daemon proxy socket. */
  readonly socketPath: UnixSocketPath;
  /** The agent's buildx builder definition; `null` when `docker buildx create` failed. */
  readonly buildx: BuildxBuilderDefinition | null;
}
