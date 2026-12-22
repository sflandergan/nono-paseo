import type { ExecId } from "../docker-object-id.ts";
import type { ContainerReference, NetworkReference } from "../docker-object-reference.ts";
import type { HostBindSource } from "../docker-workspace-mounts/host-bind-source.ts";
import type { VolumeName } from "../volume-name.ts";

/**
 * The Docker object references one request uses, for the proxy to resolve with the daemon before
 * the request policy judges it.
 */

/** Every container, network, exec instance, and volume name one request names. */
export interface DockerObjectReferences {
  /** Each must exist, else the request is denied as not found. */
  readonly containers: readonly ContainerReference[];
  /** Each must exist, else the request is denied as not found. */
  readonly networks: readonly NetworkReference[];
  /** Each must exist, else the request is denied as not found. */
  readonly execInstances: readonly ExecId[];
  /** Looked up by name; absence is not an error. */
  readonly volumeNames: readonly VolumeName[];
  /** Host paths for the proxy to resolve with symlinks followed; refused by policy, not lookup. */
  readonly hostBindSources: readonly HostBindSource[];
  /** A bind asks for SELinux relabelling, so the proxy asks the daemon whether it uses SELinux. */
  readonly selinuxRelabel: boolean;
}

/** A request that names no container, network, exec instance, or volume. */
export const noDockerObjectReferences: DockerObjectReferences = {
  containers: [],
  networks: [],
  execInstances: [],
  volumeNames: [],
  hostBindSources: [],
  selinuxRelabel: false,
};

/** Concatenates reference lists in order; duplicates stay because the proxy resolves each once. */
export function mergeDockerObjectReferences(
  parts: readonly DockerObjectReferences[],
): DockerObjectReferences {
  return {
    containers: parts.flatMap((part) => part.containers),
    networks: parts.flatMap((part) => part.networks),
    execInstances: parts.flatMap((part) => part.execInstances),
    volumeNames: parts.flatMap((part) => part.volumeNames),
    hostBindSources: parts.flatMap((part) => part.hostBindSources),
    selinuxRelabel: parts.some((part) => part.selinuxRelabel),
  };
}
