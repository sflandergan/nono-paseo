import { isJsonObject } from "../json-object.ts";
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

/** The daemon's answers, why a lookup could not reach the daemon, or the daemon's error answer. */
export type DockerObjectResolution =
  | { readonly kind: "resolved"; readonly resolved: ResolvedDockerObjects }
  | { readonly kind: "unreachable"; readonly reason: string }
  | {
      readonly kind: "daemon-error";
      readonly status: number;
      /** The daemon's JSON `message`, or a description of the status and lookup path. */
      readonly message: string;
      /** The daemon path the lookup asked for. */
      readonly lookupPath: string;
    };

/**
 * Asks the daemon what each container, network, volume name, and exec instance means right now,
 * with one lookup per distinct reference. A `200` reply resolves the object; a `404` reply means
 * the daemon knows no such object, and for a volume name that the name is free. Any other reply
 * stops resolution with the daemon's error.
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
  if (containerFailure !== null) return containerFailure;
  const networkFailure = await resolveNetworks(daemon, references.networks, networks);
  if (networkFailure !== null) return networkFailure;
  const execFailure = await resolveExecInstances(daemon, references.execInstances, execInstances);
  if (execFailure !== null) return execFailure;
  const volumeFailure = await resolveVolumes(daemon, references.volumeNames, volumes);
  if (volumeFailure !== null) return volumeFailure;
  return {
    kind: "resolved",
    resolved: {
      containerId: (reference) => containers.get(reference) ?? null,
      network: (reference) => networks.get(reference) ?? null,
      execInstance: (execId) => execInstances.get(execId) ?? null,
      volumeExists: (name) => volumes.get(name) ?? false,
      hostBindSource: () => null,
      daemonReportsSelinux: () => null,
    },
  };
}

type DockerObjectResolutionFailure = Exclude<DockerObjectResolution, { readonly kind: "resolved" }>;

type LookupAnswer =
  | { readonly kind: "found"; readonly json: unknown }
  | { readonly kind: "absent" }
  | DockerObjectResolutionFailure;

async function resolveContainers(
  daemon: DockerDaemonClient,
  references: readonly ContainerReference[],
  resolved: Map<ContainerReference, ContainerId | null>,
): Promise<DockerObjectResolutionFailure | null> {
  for (const reference of new Set(references)) {
    const lookupPath = `/containers/${encodeURIComponent(reference)}/json`;
    const answer = await lookUp(daemon, lookupPath);
    if (answer.kind === "unreachable" || answer.kind === "daemon-error") return answer;
    resolved.set(
      reference,
      answer.kind === "found" ? parseContainerId(stringField(answer.json, "Id")) : null,
    );
  }
  return null;
}

async function resolveNetworks(
  daemon: DockerDaemonClient,
  references: readonly NetworkReference[],
  resolved: Map<NetworkReference, NetworkIdentity | null>,
): Promise<DockerObjectResolutionFailure | null> {
  for (const reference of new Set(references)) {
    const lookupPath = `/networks/${encodeURIComponent(reference)}`;
    const answer = await lookUp(daemon, lookupPath);
    if (answer.kind === "unreachable" || answer.kind === "daemon-error") return answer;
    resolved.set(reference, answer.kind === "found" ? networkIdentity(answer.json) : null);
  }
  return null;
}

async function resolveExecInstances(
  daemon: DockerDaemonClient,
  execIds: readonly ExecId[],
  resolved: Map<ExecId, ExecInstanceIdentity | null>,
): Promise<DockerObjectResolutionFailure | null> {
  for (const execId of new Set(execIds)) {
    const lookupPath = `/exec/${encodeURIComponent(execId)}/json`;
    const answer = await lookUp(daemon, lookupPath);
    if (answer.kind === "unreachable" || answer.kind === "daemon-error") return answer;
    resolved.set(execId, answer.kind === "found" ? execInstanceIdentity(answer.json) : null);
  }
  return null;
}

async function resolveVolumes(
  daemon: DockerDaemonClient,
  names: readonly VolumeName[],
  resolved: Map<VolumeName, boolean>,
): Promise<DockerObjectResolutionFailure | null> {
  for (const name of new Set(names)) {
    const lookupPath = `/volumes/${encodeURIComponent(name)}`;
    const answer = await lookUp(daemon, lookupPath);
    if (answer.kind === "unreachable" || answer.kind === "daemon-error") return answer;
    resolved.set(name, answer.kind === "found");
  }
  return null;
}

/** Asks the daemon one lookup path; only `200` and `404` are ordinary lookup answers. */
async function lookUp(daemon: DockerDaemonClient, lookupPath: string): Promise<LookupAnswer> {
  const result = await daemon.requestJson("GET", lookupPath);
  if (!result.reachable) return { kind: "unreachable", reason: result.reason };
  if (result.status === 404) return { kind: "absent" };
  if (result.status !== 200) {
    return {
      kind: "daemon-error",
      status: result.status,
      message:
        stringField(result.json, "message") ??
        `Docker daemon answered ${result.status} to ${lookupPath}`,
      lookupPath,
    };
  }
  return { kind: "found", json: result.json };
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
