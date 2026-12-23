import type { ContainerId, ExecId, NetworkId } from "../docker-object-id.ts";
import type { ContainerReference, NetworkReference } from "../docker-object-reference.ts";
import type { HostBindSource } from "../docker-workspace-mounts/host-bind-source.ts";
import type { ResolvedPath } from "../resolved-path.ts";
import type { VolumeName } from "../volume-name.ts";

/**
 * The daemon's answers for the Docker object references of one request: the identity of each
 * container, network, and exec instance, and whether a volume name exists.
 */

/** A network as the daemon identifies it: its full ID and its name. */
export interface NetworkIdentity {
  readonly id: NetworkId;
  readonly name: string;
}

/** An exec instance as the daemon identifies it: its ID and the container it runs in. */
export interface ExecInstanceIdentity {
  readonly id: ExecId;
  readonly containerId: ContainerId;
}

/** Where a host bind source leads on the host, or why that cannot be said. */
export type HostBindSourceResolution =
  | { readonly kind: "resolved"; readonly path: ResolvedPath; readonly exists: boolean }
  | { readonly kind: "unresolvable"; readonly reason: string };

/**
 * The daemon's answers for the references a request uses, looked up by the proxy before judging.
 * `null` means the daemon knows no such container, network, or exec instance.
 */
export interface ResolvedDockerObjects {
  containerId(reference: ContainerReference): ContainerId | null;
  network(reference: NetworkReference): NetworkIdentity | null;
  execInstance(execId: ExecId): ExecInstanceIdentity | null;
  /** True when a volume of this name exists; a volume create must not adopt it. */
  volumeExists(name: VolumeName): boolean;
  /** `null` when the source was not resolved. */
  hostBindSource(source: HostBindSource): HostBindSourceResolution | null;
  /** Whether the daemon reports SELinux; `null` when that cannot be determined. */
  daemonReportsSelinux(): boolean | null;
}
