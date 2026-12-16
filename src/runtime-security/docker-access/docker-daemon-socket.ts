import type { DockerAccessLogger } from "./docker-access-logger.ts";
import { resolveDockerEndpoint } from "./docker-endpoint.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * The host's Docker daemon socket that Docker access binds to: checks availability and reports an
 * unavailable reason once per process.
 */

/** The host's Docker daemon socket that Docker access binds to when available. */
export interface DockerDaemonSocket {
  /** The socket, or `null`; the reason for `null` is reported once per process. */
  available(): Promise<UnixSocketPath | null>;
}

/**
 * Creates the host's Docker daemon socket check for one plugin process.
 *
 * Reads the daemon endpoint from `env`; an unavailable reason is reported once through `logger`.
 */
export function createDockerDaemonSocket(
  env: NodeJS.ProcessEnv,
  logger: DockerAccessLogger,
): DockerDaemonSocket {
  let reportedUnavailable = false;
  return {
    async available() {
      const endpoint = await resolveDockerEndpoint(env);
      if (endpoint.available) return endpoint.socketPath;
      if (!reportedUnavailable) {
        reportedUnavailable = true;
        logger.warn(
          `nono-paseo: ${endpoint.reason}; agents of a supported provider open without Docker access`,
        );
      }
      return null;
    },
  };
}
