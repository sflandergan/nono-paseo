import { posix } from "node:path";
import { isJsonObject } from "../../json-object.ts";
import type { DockerWorkspaceVolume } from "../docker-workspace-mounts/docker-workspace-volume.ts";

/**
 * Shows each Docker workspace mount in a container reply as the host bind mount the client asked
 * for.
 */

/** A container inspect body with `Mounts` and `HostConfig.Mounts` as binds. */
export function inspectWithHostBinds(replyJson: unknown, volume: DockerWorkspaceVolume): unknown {
  if (!isJsonObject(replyJson)) return replyJson;
  const hostConfig = replyJson["HostConfig"];
  const requested = isJsonObject(hostConfig) ? hostConfig["Mounts"] : undefined;
  const shown = listRowWithHostBinds(replyJson, requested, volume);
  if (!isJsonObject(hostConfig) || !Array.isArray(requested)) return shown;
  return {
    ...shown,
    HostConfig: {
      ...hostConfig,
      Mounts: requested.map((mount) => requestedAsBind(mount, volume)),
    },
  };
}

/**
 * A container row with `Mounts` as binds. `requestedMounts` is the container's
 * `HostConfig.Mounts`; a mount it does not list, such as an inherited one, shows the workspace
 * directory.
 */
export function listRowWithHostBinds(
  row: Record<string, unknown>,
  requestedMounts: unknown,
  volume: DockerWorkspaceVolume,
): Record<string, unknown> {
  const mounts = row["Mounts"];
  if (!Array.isArray(mounts)) return row;
  const subpaths = subpathsByTarget(requestedMounts, volume);
  return {
    ...row,
    Mounts: mounts.map((mount) => {
      if (!isJsonObject(mount) || mount["Name"] !== volume.name) return mount;
      const readWrite = mount["RW"] !== false;
      return {
        Type: "bind",
        Source: hostPath(subpaths.get(String(mount["Destination"])), volume),
        Destination: mount["Destination"],
        Mode: readWrite ? "" : "ro",
        RW: readWrite,
        Propagation: "rprivate",
      };
    }),
  };
}

export function usesVolume(row: unknown, volume: DockerWorkspaceVolume): boolean {
  if (!isJsonObject(row) || !Array.isArray(row["Mounts"])) return false;
  return row["Mounts"].some((mount) => isJsonObject(mount) && mount["Name"] === volume.name);
}

function requestedAsBind(mount: unknown, volume: DockerWorkspaceVolume): unknown {
  if (!isJsonObject(mount) || mount["Source"] !== volume.name) return mount;
  return {
    Type: "bind",
    Source: hostPath(subpathOf(mount), volume),
    Target: mount["Target"],
    ...(mount["ReadOnly"] === true ? { ReadOnly: true } : {}),
  };
}

function subpathsByTarget(
  requestedMounts: unknown,
  volume: DockerWorkspaceVolume,
): ReadonlyMap<string, string | undefined> {
  const requested = Array.isArray(requestedMounts) ? requestedMounts : [];
  return new Map(
    requested.flatMap((mount) =>
      isJsonObject(mount) && mount["Source"] === volume.name
        ? [[String(mount["Target"]), subpathOf(mount)] as const]
        : [],
    ),
  );
}

function subpathOf(mount: Record<string, unknown>): string | undefined {
  const options = mount["VolumeOptions"];
  const subpath = isJsonObject(options) ? options["Subpath"] : undefined;
  return typeof subpath === "string" ? subpath : undefined;
}

function hostPath(subpath: string | undefined, volume: DockerWorkspaceVolume): string {
  return subpath === undefined
    ? volume.workspaceDirectory
    : posix.join(volume.workspaceDirectory, subpath);
}
