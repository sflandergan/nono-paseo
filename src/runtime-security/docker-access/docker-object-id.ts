/**
 * The validated Docker object identifiers that name containers, networks, and exec instances.
 */

declare const containerIdBrand: unique symbol;
declare const networkIdBrand: unique symbol;
declare const execIdBrand: unique symbol;

/**
 * A container's full Docker object ID.
 *
 * Only `parseContainerId` creates it, from a daemon answer or the file that keeps an agent's
 * Docker objects. A short ID or a name is a container reference, never a container ID.
 */
export type ContainerId = string & { readonly [containerIdBrand]: "ContainerId" };

/**
 * A network's full Docker object ID, either the 64-character local form or the 25-character
 * swarm-scoped form.
 *
 * Only `parseNetworkId` creates it, from a daemon answer or the file that keeps an agent's
 * Docker objects.
 */
export type NetworkId = string & { readonly [networkIdBrand]: "NetworkId" };

/**
 * A Docker exec instance's full ID.
 *
 * Only `parseExecId` creates it, from a daemon answer.
 */
export type ExecId = string & { readonly [execIdBrand]: "ExecId" };

const CONTAINER_ID_PATTERN = /^[0-9a-f]{64}$/;
const NETWORK_ID_PATTERN = /^(?:[0-9a-f]{64}|[0-9a-z]{25})$/;
const EXEC_ID_PATTERN = /^[0-9a-f]{64}$/;

/** Returns a container's 64-character lower-case hex ID, or `null` for anything else. */
export function parseContainerId(value: unknown): ContainerId | null {
  return typeof value === "string" && CONTAINER_ID_PATTERN.test(value)
    ? (value as ContainerId)
    : null;
}

/** Returns a network's full or swarm-scoped ID, or `null` for anything else. */
export function parseNetworkId(value: unknown): NetworkId | null {
  return typeof value === "string" && NETWORK_ID_PATTERN.test(value) ? (value as NetworkId) : null;
}

/** Returns an exec instance's 64-character lower-case hex ID, or `null` for anything else. */
export function parseExecId(value: unknown): ExecId | null {
  return typeof value === "string" && EXEC_ID_PATTERN.test(value) ? (value as ExecId) : null;
}
