/**
 * The Docker network mode names and their predicates: the default bridge network, no networking,
 * the host network, and the daemon-default mode. No other module spells these literals.
 */

/** The daemon's default bridge network: any agent may join it without owning it. */
export const DEFAULT_DOCKER_BRIDGE_NETWORK = "bridge";

/** The mode that turns container networking off. */
export const NO_NETWORKING_MODE = "none";

/** The host's own network; never allowed for a sandboxed container. */
export const HOST_NETWORK_MODE = "host";

/** The mode that asks the daemon for its default network. */
const DAEMON_DEFAULT_NETWORK_MODE = "default";

/** True for the default Docker bridge network. */
export function isDefaultDockerBridgeNetwork(name: string): boolean {
  return name === DEFAULT_DOCKER_BRIDGE_NETWORK;
}

/** True for the "no networking" mode. */
export function isNoNetworking(name: string): boolean {
  return name === NO_NETWORKING_MODE;
}

/** True for the host network, which the policy always denies. */
export function isHostNetwork(name: string): boolean {
  return name === HOST_NETWORK_MODE;
}

/** True for `""` and `default`, which both mean the daemon's default network. */
export function isDaemonDefaultNetworkMode(name: string): boolean {
  return name === "" || name === DAEMON_DEFAULT_NETWORK_MODE;
}

/** True for the networks any agent may use without owning them: the default bridge and none. */
export function isSharedNetwork(name: string): boolean {
  return isDefaultDockerBridgeNetwork(name) || isNoNetworking(name);
}
