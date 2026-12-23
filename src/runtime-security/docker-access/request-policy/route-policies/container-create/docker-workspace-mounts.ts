import { posix } from "node:path";
import { isJsonObject } from "../../../../json-object.ts";
import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import { dockerWorkspaceVolumeName } from "../../../docker-workspace-mounts/docker-workspace-volume.ts";
import type { ResolvedPath } from "../../../resolved-path.ts";
import { isDeny, type Deny } from "../../docker-policy-decision.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";
import {
  parseContainerPath,
  hostBindMountOfBind,
  hostBindMountOfMount,
  isBindMountEntry,
  type HostBindMount,
} from "./host-bind-mounts.ts";

/**
 * Rewrites the reviewed host bind mounts of a container create into mounts of the Docker workspace
 * volume, and drops device creation where the container can reach the workspace directory.
 */

export interface DockerWorkspaceMountRewrite {
  readonly body: Record<string, unknown>;
  /** The host bind mounts that became Docker workspace mounts. */
  readonly hostBinds: readonly HostBindMount[];
  readonly directoriesToCreate: readonly ResolvedPath[];
}

const DEVICE_CAPABILITY_DROPS: readonly string[] = ["MKNOD", "CAP_MKNOD", "ALL"];

/** Returns a new body; a body without host bind mounts or `VolumesFrom` is returned unchanged. */
export function withDockerWorkspaceMounts(
  body: Readonly<Record<string, unknown>>,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerWorkspaceMountRewrite {
  const hostConfig = isJsonObject(body["HostConfig"]) ? body["HostConfig"] : {};
  const { binds, mounts } = readMountEntries(hostConfig);
  const boundByBinds = binds.flatMap(({ hostBind }) => hostBind ?? []);
  const hostBinds = [...boundByBinds, ...mounts.flatMap(({ hostBind }) => hostBind ?? [])];
  if (hostBinds.length === 0 && listField(hostConfig, "VolumesFrom").length === 0) {
    return { body: { ...body }, hostBinds, directoriesToCreate: [] };
  }
  const asVolume = (hostBind: HostBindMount) => volumeMount(hostBind, agent, dockerObjects);
  const rewritten = {
    ...hostConfig,
    ...(boundByBinds.length === 0
      ? {}
      : { Binds: binds.filter(({ hostBind }) => hostBind === null).map(({ entry }) => entry) }),
    ...(hostBinds.length === 0
      ? {}
      : {
          Mounts: [
            ...mounts.map(({ entry, hostBind }) =>
              hostBind === null ? entry : asVolume(hostBind),
            ),
            ...boundByBinds.map(asVolume),
          ],
        }),
    CapDrop: withoutDeviceCreation(listField(hostConfig, "CapDrop")),
  };
  return {
    body: withoutShadowedVolumes({ ...body, HostConfig: rewritten }, hostBinds),
    hostBinds,
    directoriesToCreate: missingSources(hostBinds, dockerObjects),
  };
}

/** Each `Binds` and `Mounts` entry with the host bind mount it describes, if it is one. */
function readMountEntries(hostConfig: Readonly<Record<string, unknown>>) {
  return {
    binds: listField(hostConfig, "Binds").map((entry) => ({
      entry,
      hostBind: reviewed(hostBindMountOfBind(entry)),
    })),
    mounts: listField(hostConfig, "Mounts").map((entry) => ({
      entry,
      hostBind: isBindMountEntry(entry) ? reviewed(hostBindMountOfMount(entry)) : null,
    })),
  };
}

function volumeMount(
  mount: HostBindMount,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Record<string, unknown> {
  const permission = agent.mountPermission;
  const resolution = dockerObjects.hostBindSource(mount.source);
  if (!permission.allowed || resolution?.kind !== "resolved") {
    throw new Error(`Host bind mount "${mount.source}" was rewritten before it was reviewed.`);
  }
  const subpath = posix.relative(permission.workspaceDirectory, resolution.path);
  return {
    Type: "volume",
    Source: dockerWorkspaceVolumeName(agent.agentId),
    Target: mount.target,
    ReadOnly: mount.readOnly,
    // NoCopy keeps bind behaviour: Docker would otherwise copy image files into an empty directory.
    VolumeOptions: { NoCopy: true, ...(subpath === "" ? {} : { Subpath: subpath }) },
  };
}

function withoutDeviceCreation(dropped: readonly unknown[]): readonly unknown[] {
  const already = dropped.some(
    (entry) => typeof entry === "string" && DEVICE_CAPABILITY_DROPS.includes(entry.toUpperCase()),
  );
  return already ? dropped : [...dropped, "MKNOD"];
}

/** A `Volumes` entry for a bound path would add an anonymous volume at the same target. */
function withoutShadowedVolumes(
  body: Record<string, unknown>,
  hostBinds: readonly HostBindMount[],
): Record<string, unknown> {
  const volumes = body["Volumes"];
  if (!isJsonObject(volumes)) return body;
  const targets = new Set<string>(hostBinds.map((mount) => mount.target));
  const kept = Object.entries(volumes).filter(
    ([target]) => !targets.has(parseContainerPath(target) ?? target),
  );
  return { ...body, Volumes: Object.fromEntries(kept) };
}

function missingSources(
  hostBinds: readonly HostBindMount[],
  dockerObjects: ResolvedDockerObjects,
): readonly ResolvedPath[] {
  const missing = hostBinds.flatMap((mount) => {
    const resolution = dockerObjects.hostBindSource(mount.source);
    return resolution?.kind === "resolved" && !resolution.exists ? [resolution.path] : [];
  });
  return [...new Set(missing)];
}

function reviewed(hostBind: HostBindMount | Deny | null): HostBindMount | null {
  if (hostBind !== null && isDeny(hostBind)) {
    throw new Error(`A refused host bind mount reached the rewrite: ${hostBind.reason}`);
  }
  return hostBind;
}

function listField(object: Readonly<Record<string, unknown>>, field: string): readonly unknown[] {
  const value = object[field];
  return Array.isArray(value) ? value : [];
}
