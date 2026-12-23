import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { AgentDockerBuilder } from "../docker-builder/docker-builders.ts";
import type { DockerAccessLogger } from "../docker-access-logger.ts";
import type { DockerApiVersion } from "../docker-api-version.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";

/** What one running Docker daemon proxy works with. */

/** The daemon, agent objects, logger, and cached API version of one running Docker daemon proxy. */
export interface DockerProxyContext {
  readonly daemon: DockerDaemonClient;
  readonly objects: AgentDockerObjects;
  /** The agent's Docker builder: provisioned on its inspect or on a container list, and busy while an exec stream into it is open. */
  readonly dockerBuilder: AgentDockerBuilder;
  readonly logger: DockerAccessLogger;
  /** The daemon's API version once a lookup succeeds; `null` retries it on the next request. */
  knownApiVersion: DockerApiVersion | null;
}
