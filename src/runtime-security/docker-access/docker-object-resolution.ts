import type { DockerDaemonClient } from "./docker-daemon-client.ts";
import {
  parseContainerId,
  parseExecId,
  parseNetworkId,
  type ContainerId,
  type ExecId,
  type NetworkId,
} from "./docker-object-id.ts";
import type { ContainerReference, NetworkReference } from "./docker-object-reference.ts";
import { isJsonObject } from "./strict-json.ts";
import type { DockerObjectReferences } from "./request-policy/docker-object-references.ts";
import type {
  ExecInstanceIdentity,
  NetworkIdentity,
  ResolvedDockerObjects,
} from "./request-policy/resolved-docker-objects.ts";
import type { VolumeName } from "./volume-name.ts";

/**
 * The proxy's Docker object lookups: asks the daemon what the references of one request name right
 * now and returns the answers the Docker request policy judges the request with.
 */

/** The daemon's answers, or why they could not be read. */
export type DockerObjectResolution =
  | { readonly reachable: true; readonly resolved: ResolvedDockerObjects }
  | { readonly reachable: false; readonly reason: string };

/**
 * Asks the daemon what each container, network, volume name, and exec instance means right now,
 * with one lookup per distinct reference. A reply other than `200` means the daemon knows no such
 * object; for a volume name it means the name is free.
 */
export async function resolveDockerObjectReferences(
  daemon: DockerDaemonClient,
  references: DockerObjectReferences,
): Promise<DockerObjectResolution> {
  const containers = new Map<ContainerReference, ContainerId | null>();
  const networks = new Map<NetworkReference, NetworkIdentity | null>();
  const execInstances = new Map<ExecId, ExecInstanceIdentity | null>();
  const volumes = new Map<VolumeName, boolean>();
  const containerFailure = await resolveContainers(daemon, references.containers, containers);
  if (containerFailure !== null) return { reachable: false, reason: containerFailure };
  const networkFailure = await resolveNetworks(daemon, references.networks, networks);
  if (networkFailure !== null) return { reachable: false, reason: networkFailure };
  const execFailure = await resolveExecInstances(daemon, references.execInstances, execInstances);
  if (execFailure !== null) return { reachable: false, reason: execFailure };
  const volumeFailure = await resolveVolumes(daemon, references.volumeNames, volumes);
  if (volumeFailure !== null) return { reachable: false, reason: volumeFailure };
  return {
    reachable: true,
    resolved: {
      containerId: (reference) => containers.get(reference) ?? null,
      network: (reference) => networks.get(reference) ?? null,
      execInstance: (execId) => execInstances.get(execId) ?? null,
      volumeExists: (name) => volumes.get(name) ?? false,
    },
  };
}

async function resolveContainers(
  daemon: DockerDaemonClient,
  references: readonly ContainerReference[],
  resolved: Map<ContainerReference, ContainerId | null>,
): Promise<string | null> {
  for (const reference of new Set(references)) {
    const result = await daemon.requestJson(
      "GET",
      `/containers/${encodeURIComponent(reference)}/json`,
    );
    if (!result.reachable) return result.reason;
    resolved.set(
      reference,
      result.status === 200 ? parseContainerId(stringField(result.json, "Id")) : null,
    );
  }
  return null;
}

async function resolveNetworks(
  daemon: DockerDaemonClient,
  references: readonly NetworkReference[],
  resolved: Map<NetworkReference, NetworkIdentity | null>,
): Promise<string | null> {
  for (const reference of new Set(references)) {
    const result = await daemon.requestJson("GET", `/networks/${encodeURIComponent(reference)}`);
    if (!result.reachable) return result.reason;
    resolved.set(reference, result.status === 200 ? networkIdentity(result.json) : null);
  }
  return null;
}

async function resolveExecInstances(
  daemon: DockerDaemonClient,
  execIds: readonly ExecId[],
  resolved: Map<ExecId, ExecInstanceIdentity | null>,
): Promise<string | null> {
  for (const execId of new Set(execIds)) {
    const result = await daemon.requestJson("GET", `/exec/${encodeURIComponent(execId)}/json`);
    if (!result.reachable) return result.reason;
    resolved.set(execId, result.status === 200 ? execInstanceIdentity(result.json) : null);
  }
  return null;
}

async function resolveVolumes(
  daemon: DockerDaemonClient,
  names: readonly VolumeName[],
  resolved: Map<VolumeName, boolean>,
): Promise<string | null> {
  for (const name of new Set(names)) {
    const result = await daemon.requestJson("GET", `/volumes/${encodeURIComponent(name)}`);
    if (!result.reachable) return result.reason;
    resolved.set(name, result.status === 200);
  }
  return null;
}

/** An exec instance's ID and its container's ID, both full; `null` when either does not parse. */
function execInstanceIdentity(json: unknown): ExecInstanceIdentity | null {
  const id = parseExecId(stringField(json, "ID"));
  const containerId = parseContainerId(stringField(json, "ContainerID"));
  return id === null || containerId === null ? null : { id, containerId };
}

function networkIdentity(json: unknown): NetworkIdentity | null {
  const id = parseNetworkId(stringField(json, "Id"));
  const name = stringField(json, "Name");
  return id === null || name === null ? null : { id, name };
}

function stringField(json: unknown, field: string): string | null {
  return isJsonObject(json) && typeof json[field] === "string" ? json[field] : null;
}
