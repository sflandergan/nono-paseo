import type { AgentId } from "../agent-id.ts";
import { agentPathKeyFor, type AgentPathKey } from "./agent-path-key.ts";
import type { ContainerId, NetworkId } from "./docker-object-id.ts";
import {
  MOUNT_PERMISSION_NOT_CHECKED,
  type MountPermission,
} from "./docker-workspace-mounts/mount-permission.ts";
import type { DockerWorkspaceVolume } from "./docker-workspace-mounts/docker-workspace-volume.ts";
import type { WorkspaceDirectoryIdentity } from "./docker-workspace-mounts/workspace-directory-identity.ts";
import { GENERATED_VOLUME_NAME_PREFIX, parseVolumeName, type VolumeName } from "./volume-name.ts";

/**
 * Models one agent's Docker objects and saves their state after every change.
 */

/** A container, network, or volume belonging to one agent. */
export type AgentDockerObject =
  | { readonly kind: "container"; readonly id: ContainerId }
  | { readonly kind: "network"; readonly id: NetworkId }
  | { readonly kind: "volume"; readonly name: VolumeName };

/**
 * A read-only copy of one agent's Docker objects, taken when the request policy judges a request:
 * later changes to the agent's objects do not change it.
 */
export interface AgentDockerObjectsSnapshot {
  readonly agentId: AgentId;
  readonly containers: ReadonlySet<ContainerId>;
  readonly networks: ReadonlySet<NetworkId>;
  readonly volumes: ReadonlySet<VolumeName>;
  readonly mountPermission: MountPermission;
  /** The container recorded as the agent's Docker builder, or `null`. */
  readonly dockerBuilder: ContainerId | null;
}

/** The saved contents of the file that keeps one agent's Docker objects. */
export interface AgentDockerObjectsState {
  readonly agentId: AgentId;
  readonly containers: readonly ContainerId[];
  readonly networks: readonly NetworkId[];
  readonly volumes: readonly VolumeName[];
  /** How many anonymous volume names have been reserved for the agent. */
  readonly anonymousVolumeCount: number;
  /** The container that is the agent's Docker builder, or `null`; always one of `containers`. */
  readonly dockerBuilder: ContainerId | null;
  /** The identity recorded when Paseo last opened the agent. */
  readonly workspaceDirectoryIdentity: WorkspaceDirectoryIdentity | null;
  /** Recorded before the volume is created, so clean-up always finds it. */
  readonly dockerWorkspaceVolume: DockerWorkspaceVolume | null;
}

/**
 * One agent's Docker objects: the containers, networks, and volumes created through its Docker
 * daemon proxy, and the sole authority for what the agent may reach.
 *
 * Containers and networks are identified by full ID only: a name can be reused after the object it
 * named is removed or renamed, so a remembered name would hand another object to the agent. A
 * volume is identified by name.
 */
export interface AgentDockerObjects {
  readonly agentId: AgentId;
  hasContainer(id: ContainerId): boolean;
  hasNetwork(id: NetworkId): boolean;
  hasVolume(name: VolumeName): boolean;
  /** Adds an object and resolves when the new state is saved. */
  add(object: AgentDockerObject): Promise<void>;
  /** Removes an object and resolves when the new state is saved. */
  remove(object: AgentDockerObject): Promise<void>;
  containers(): readonly ContainerId[];
  networks(): readonly NetworkId[];
  volumes(): readonly VolumeName[];
  /** The container recorded as the agent's Docker builder, or `null`. */
  dockerBuilder(): ContainerId | null;
  /**
   * Adds the container and records it as the agent's Docker builder, replacing any earlier record;
   * resolves when the new state is saved. Removing that container clears the record.
   */
  recordDockerBuilder(id: ContainerId): Promise<void>;
  workspaceDirectoryIdentity(): WorkspaceDirectoryIdentity | null;
  /** Kept apart from `volumes()`, so the agent cannot reach it by name. */
  dockerWorkspaceVolume(): DockerWorkspaceVolume | null;
  mountPermission(): MountPermission;
  /** Refuses Docker workspace mounts until the permission is checked again; nothing is saved. */
  resetMountPermission(): void;
  /** Saves the identity and keeps the permission in memory. */
  recordWorkspaceDirectory(
    identity: WorkspaceDirectoryIdentity | null,
    permission: MountPermission,
  ): Promise<void>;
  recordDockerWorkspaceVolume(volume: DockerWorkspaceVolume): Promise<void>;
  forgetDockerWorkspaceVolume(): Promise<void>;
  /** Returns a read-only copy of the objects at this moment for the request policy. */
  snapshot(): AgentDockerObjectsSnapshot;
  /** Saves the current state even when nothing changed; resolves when saved. Never rejects. */
  saveState(): Promise<void>;
  /** Reserves the next generated name for an anonymous volume and queues saving the full state. */
  reserveAnonymousVolumeName(): VolumeName;
}

/**
 * Creates one agent's Docker objects from a saved state. `save` receives the full state after
 * every change, on `saveState`, and after every anonymous volume name reservation; the save queue
 * never rejects, and a change's promise is that save's promise.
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
    add: (object) => change((current) => addObject(current, object)),
    remove: (object) => change((current) => removeObject(current, object)),
    containers: () => [...objects.containers],
    networks: () => [...objects.networks],
    volumes: () => [...objects.volumes],
    dockerBuilder: () => objects.dockerBuilder,
    recordDockerBuilder: (id) =>
      change((current) => {
        current.containers.add(id);
        current.dockerBuilder = id;
      }),
    workspaceDirectoryIdentity: () => objects.workspaceDirectoryIdentity,
    dockerWorkspaceVolume: () => objects.dockerWorkspaceVolume,
    mountPermission: () => objects.mountPermission,
    resetMountPermission: () => {
      objects.mountPermission = MOUNT_PERMISSION_NOT_CHECKED;
    },
    recordWorkspaceDirectory: (identity, permission) =>
      change((current) => {
        current.workspaceDirectoryIdentity = identity;
        current.mountPermission = permission;
      }),
    recordDockerWorkspaceVolume: (volume) =>
      change((current) => {
        current.dockerWorkspaceVolume = volume;
      }),
    forgetDockerWorkspaceVolume: () =>
      change((current) => {
        current.dockerWorkspaceVolume = null;
      }),
    snapshot: () => snapshotObjects(objects),
    saveState: () => save(snapshotOf(objects)),
    reserveAnonymousVolumeName: () => {
      const name = reserveName(objects);
      void save(snapshotOf(objects));
      return name;
    },
  };
}

interface MutableObjects {
  readonly agentId: AgentId;
  readonly pathKey: AgentPathKey;
  readonly containers: Set<ContainerId>;
  readonly networks: Set<NetworkId>;
  readonly volumes: Set<VolumeName>;
  anonymousVolumeCount: number;
  dockerBuilder: ContainerId | null;
  workspaceDirectoryIdentity: WorkspaceDirectoryIdentity | null;
  dockerWorkspaceVolume: DockerWorkspaceVolume | null;
  /** Not saved: it is checked each time Paseo opens the agent. */
  mountPermission: MountPermission;
}

function mutableObjects(state: AgentDockerObjectsState): MutableObjects {
  return {
    agentId: state.agentId,
    pathKey: agentPathKeyFor(state.agentId),
    containers: new Set(state.containers),
    networks: new Set(state.networks),
    volumes: new Set(state.volumes),
    anonymousVolumeCount: state.anonymousVolumeCount,
    dockerBuilder:
      state.dockerBuilder !== null && state.containers.includes(state.dockerBuilder)
        ? state.dockerBuilder
        : null,
    workspaceDirectoryIdentity: state.workspaceDirectoryIdentity,
    dockerWorkspaceVolume: state.dockerWorkspaceVolume,
    mountPermission: MOUNT_PERMISSION_NOT_CHECKED,
  };
}

function snapshotOf(objects: MutableObjects): AgentDockerObjectsState {
  return {
    agentId: objects.agentId,
    containers: [...objects.containers],
    networks: [...objects.networks],
    volumes: [...objects.volumes],
    anonymousVolumeCount: objects.anonymousVolumeCount,
    dockerBuilder: objects.dockerBuilder,
    workspaceDirectoryIdentity: objects.workspaceDirectoryIdentity,
    dockerWorkspaceVolume: objects.dockerWorkspaceVolume,
  };
}

function snapshotObjects(objects: MutableObjects): AgentDockerObjectsSnapshot {
  return {
    agentId: objects.agentId,
    containers: new Set(objects.containers),
    networks: new Set(objects.networks),
    volumes: new Set(objects.volumes),
    mountPermission: objects.mountPermission,
    dockerBuilder: objects.dockerBuilder,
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
      if (objects.dockerBuilder === object.id) objects.dockerBuilder = null;
      return;
    case "network":
      objects.networks.delete(object.id);
      return;
    case "volume":
      objects.volumes.delete(object.name);
      return;
  }
}

function reserveName(objects: MutableObjects): VolumeName {
  objects.anonymousVolumeCount += 1;
  const name = parseVolumeName(
    `${GENERATED_VOLUME_NAME_PREFIX}${objects.pathKey}-anon-${objects.anonymousVolumeCount}`,
  );
  if (name === null) {
    throw new Error(
      `The generated anonymous volume name for agent key "${objects.pathKey}" is invalid.`,
    );
  }
  return name;
}
