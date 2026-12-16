import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { describeError } from "../error-description.ts";
import { unixSocketPath, type UnixSocketPath } from "./unix-socket-path.ts";

/**
 * Resolves the host Docker daemon's unix socket endpoint from `DOCKER_HOST` and checks that it
 * exists.
 */

/** Where the upstream daemon socket is, or why Docker access is unavailable. */
export type DockerEndpoint =
  | { readonly available: true; readonly socketPath: UnixSocketPath }
  | { readonly available: false; readonly reason: string };

/** The Docker daemon's standard socket, used when `DOCKER_HOST` is unset or empty. */
export const DEFAULT_DOCKER_SOCKET_PATH: UnixSocketPath = unixSocketPath(
  "/var/run/docker.sock",
  "Docker daemon socket",
);

const UNIX_SCHEME = "unix://";

/**
 * Reads the daemon socket path from `DOCKER_HOST` without touching the filesystem.
 *
 * Unset or empty uses the default socket and `unix://<absolute path>` names a socket. Any other
 * value — tcp or ssh (including Docker-in-Docker over TCP), npipe, a relative path, or a path the
 * platform cannot use as a socket — leaves Docker access unavailable, with a reason naming the
 * value's scheme or the offending path for the launch log.
 */
export function dockerEndpointFromEnvironment(env: NodeJS.ProcessEnv): DockerEndpoint {
  const dockerHost = env["DOCKER_HOST"];
  if (dockerHost === undefined || dockerHost === "") {
    return { available: true, socketPath: DEFAULT_DOCKER_SOCKET_PATH };
  }
  if (!dockerHost.startsWith(UNIX_SCHEME)) {
    return {
      available: false,
      reason: `DOCKER_HOST uses ${schemeOf(dockerHost)}; Docker access supports only a local unix socket`,
    };
  }
  return unixSocketEndpoint(dockerHost.slice(UNIX_SCHEME.length));
}

/**
 * Resolves the upstream daemon socket, following symbolic links so Docker Desktop's
 * `/var/run/docker.sock` link resolves. Never throws: a missing daemon must never refuse a launch,
 * so every failure becomes an unavailable endpoint with a reason.
 */
export async function resolveDockerEndpoint(
  env: NodeJS.ProcessEnv = process.env,
): Promise<DockerEndpoint> {
  const endpoint = dockerEndpointFromEnvironment(env);
  if (!endpoint.available) {
    return endpoint;
  }
  try {
    const entry = await stat(endpoint.socketPath);
    return entry.isSocket()
      ? endpoint
      : { available: false, reason: `${endpoint.socketPath} is not a socket` };
  } catch {
    return { available: false, reason: `no Docker daemon socket at ${endpoint.socketPath}` };
  }
}

function unixSocketEndpoint(socketPath: string): DockerEndpoint {
  if (!isAbsolute(socketPath)) {
    return { available: false, reason: "DOCKER_HOST names a relative unix socket path" };
  }
  try {
    return { available: true, socketPath: unixSocketPath(socketPath, "Docker daemon socket") };
  } catch (error) {
    return {
      available: false,
      reason: `DOCKER_HOST does not name a usable unix socket: ${describeError(error)}`,
    };
  }
}

function schemeOf(value: string): string {
  const separator = value.indexOf("://");
  return separator === -1 ? "no scheme" : value.slice(0, separator + 3);
}
