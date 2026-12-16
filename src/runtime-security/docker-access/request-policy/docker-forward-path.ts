import type { DockerApiVersion } from "../docker-api-version.ts";
import type { TargetDockerObject } from "./docker-route-path.ts";
import type { DockerRouteMatch } from "./docker-route-policy.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * Builds the Docker API path forwarded to the daemon, substituting the resolved ID of a target
 * Docker object.
 */

/**
 * The forwarded Docker API path for a matched request: `/v<version>/<segments>`, with a target
 * container or network replaced by its full ID.
 */
export function forwardPath(
  matched: DockerRouteMatch,
  version: DockerApiVersion,
  dockerObjects: ResolvedDockerObjects,
): string {
  const segments = matched.segments.map((segment, index) =>
    index === matched.targetIndex && matched.target !== null
      ? forwardedObjectSegment(matched.target, dockerObjects)
      : segment,
  );
  return `/v${version}/${segments.map(encodeURIComponent).join("/")}`;
}

/** The full ID of a container or network, or the unchanged name of a volume or exec instance. */
function forwardedObjectSegment(
  target: TargetDockerObject,
  dockerObjects: ResolvedDockerObjects,
): string {
  switch (target.kind) {
    case "container": {
      const id = dockerObjects.containerId(target.reference);
      if (id === null) {
        throw new Error(
          `The container reference "${target.reference}" was not resolved before it was used.`,
        );
      }
      return id;
    }
    case "network": {
      const network = dockerObjects.network(target.reference);
      if (network === null) {
        throw new Error(
          `The network reference "${target.reference}" was not resolved before it was used.`,
        );
      }
      return network.id;
    }
    case "volume":
      return target.name;
    case "exec":
      return target.execId;
  }
}
