import type { BuildxBuilderDefinition } from "./docker-builder/buildx-builder-definition.ts";
import type { DockerClientConfigurationDirectory } from "./docker-client-configuration.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * What Docker access gives one launch of an agent: its Docker daemon proxy socket, its buildx
 * builder definition when written, and its Docker client configuration directory when prepared.
 */

/** What Docker access gives one launch of an agent. */
export interface AgentLaunchDockerAccess {
  /** The agent's Docker daemon proxy socket. */
  readonly socketPath: UnixSocketPath;
  /** The agent's buildx builder definition; `null` when `docker buildx create` failed. */
  readonly buildx: BuildxBuilderDefinition | null;
  /**
   * The agent's Docker client configuration directory for this launch, with the real paths of
   * its linked Docker CLI plugins; `null` when the directory could not be created.
   */
  readonly dockerClientConfigurationDirectory: DockerClientConfigurationDirectory | null;
}
