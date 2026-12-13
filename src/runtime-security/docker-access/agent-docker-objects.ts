import type { AgentId } from "../agent-id.ts";
import { agentPathKeyFor, type AgentPathKey } from "./agent-path-key.ts";
import type { ContainerId, ExecId, NetworkId } from "./docker-object-id.ts";
import { parseVolumeName, type VolumeName } from "./volume-name.ts";

/** A container, network, or volume belonging to one agent. */
export type AgentDockerObject =
  | { readonly kind: "container"; readonly id: ContainerId }
  | { readonly kind: "network"; readonly id: NetworkId }
  | { readonly kind: "volume"; readonly name: VolumeName };

/** The saved contents of the file that keeps one agent's Docker objects. */
export interface AgentDockerObjectsState {
  readonly agentId: AgentId;
  readonly containers: readonly ContainerId[];
  readonly networks: readonly NetworkId[];
  readonly volumes: readonly VolumeName[];
  /** How many anonymous volume names have been reserved for the agent. */
  readonly anonymousVolumeCount: number;
}

/**
 * One agent's Docker objects: the containers, networks, and volumes created through its Docker
 * daemon proxy, and the sole authority for what the agent may reach.
 *
 * Containers and networks are identified by full ID only: a name can be reused after the object it
 * named is removed or renamed, so a remembered name would hand another object to the agent. A
 * volume is identified by name. Exec instances are addressed by their own ID; this aggregate
 * remembers which container each exec runs in for this plugin process only.
 */
export interface AgentDockerObjects {
  readonly agentId: AgentId;
  hasContainer(id: ContainerId): boolean;
  hasNetwork(id: NetworkId): boolean;
  hasVolume(name: VolumeName): boolean;
  /** Returns the container a remembered exec runs in, or `null` for an exec the agent did not create. */
  containerOfExec(execId: ExecId): ContainerId | null;
  /** Remembers which container an exec runs in for this plugin process; this is never saved. */
  addExec(execId: ExecId, containerId: ContainerId): void;
  /** Adds an object and resolves when the new state is saved. */
  add(object: AgentDockerObject): Promise<void>;
  /** Removes an object and resolves when the new state is saved; a container's execs are forgotten too. */
  remove(object: AgentDockerObject): Promise<void>;
  containers(): readonly ContainerId[];
  networks(): readonly NetworkId[];
  volumes(): readonly VolumeName[];
  /** Reserves the next generated name for an anonymous volume; the reservation is saved with the next change. */
  reserveAnonymousVolumeName(): VolumeName;
}

interface MutableObjects {
  readonly agentId: AgentId;
  readonly pathKey: AgentPathKey;
  readonly containers: Set<ContainerId>;
  readonly networks: Set<NetworkId>;
  readonly volumes: Set<VolumeName>;
  readonly execContainers: Map<ExecId, ContainerId>;
  anonymousVolumeCount: number;
}

/**
 * Creates one agent's Docker objects from a saved state. `save` receives the full state after
 * every change, and the change's promise is that save's promise.
 */
export function createAgentDockerObjects(
  state: AgentDockerObjectsState,
  save: (state: AgentDockerObjectsState) => Promise<void>,
): AgentDockerObjects {
  const objects = mutableObjects(state);
  const change = (apply: (objects: MutableObjects) => void): Promise<void> => {
    apply(objects);
    return save(snapshotOf(objects));
  };
  return {
    agentId: objects.agentId,
    hasContainer: (id) => objects.containers.has(id),
    hasNetwork: (id) => objects.networks.has(id),
    hasVolume: (name) => objects.volumes.has(name),
    containerOfExec: (execId) => objects.execContainers.get(execId) ?? null,
    addExec: (execId, containerId) => {
      objects.execContainers.set(execId, containerId);
    },
    add: (object) => change((current) => addObject(current, object)),
    remove: (object) => change((current) => removeObject(current, object)),
    containers: () => [...objects.containers],
    networks: () => [...objects.networks],
    volumes: () => [...objects.volumes],
    reserveAnonymousVolumeName: () => reserveName(objects),
  };
}

function mutableObjects(state: AgentDockerObjectsState): MutableObjects {
  return {
    agentId: state.agentId,
    pathKey: agentPathKeyFor(state.agentId),
    containers: new Set(state.containers),
    networks: new Set(state.networks),
    volumes: new Set(state.volumes),
    execContainers: new Map(),
    anonymousVolumeCount: state.anonymousVolumeCount,
  };
}

function snapshotOf(objects: MutableObjects): AgentDockerObjectsState {
  return {
    agentId: objects.agentId,
    containers: [...objects.containers],
    networks: [...objects.networks],
    volumes: [...objects.volumes],
    anonymousVolumeCount: objects.anonymousVolumeCount,
  };
}

function addObject(objects: MutableObjects, object: AgentDockerObject): void {
  switch (object.kind) {
    case "container":
      objects.containers.add(object.id);
      return;
    case "network":
      objects.networks.add(object.id);
      return;
    case "volume":
      objects.volumes.add(object.name);
      return;
  }
}

function removeObject(objects: MutableObjects, object: AgentDockerObject): void {
  switch (object.kind) {
    case "container":
      objects.containers.delete(object.id);
      forgetExecsOf(objects, object.id);
      return;
    case "network":
      objects.networks.delete(object.id);
      return;
    case "volume":
      objects.volumes.delete(object.name);
      return;
  }
}

function forgetExecsOf(objects: MutableObjects, containerId: ContainerId): void {
  for (const [execId, owner] of objects.execContainers) {
    if (owner === containerId) objects.execContainers.delete(execId);
  }
}

function reserveName(objects: MutableObjects): VolumeName {
  objects.anonymousVolumeCount += 1;
  const name = parseVolumeName(`nono-paseo-${objects.pathKey}-anon-${objects.anonymousVolumeCount}`);
  if (name === null) {
    throw new Error(`The generated anonymous volume name for agent key "${objects.pathKey}" is invalid.`);
  }
  return name;
}
