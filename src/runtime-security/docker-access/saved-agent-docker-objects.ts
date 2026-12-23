import { parseAbsolutePath } from "../absolute-path.ts";
import { agentIdFrom, type AgentId } from "../agent-id.ts";
import { isJsonObject } from "../json-object.ts";
import type { AgentDockerObjectsState } from "./agent-docker-objects.ts";
import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
import type { DockerWorkspaceVolume } from "./docker-workspace-mounts/docker-workspace-volume.ts";
import type { WorkspaceDirectoryIdentity } from "./docker-workspace-mounts/workspace-directory-identity.ts";
import { parseVolumeName } from "./volume-name.ts";

/** The format of the file that keeps one agent's Docker objects. */

/**
 * Parses the file's text; `null` when it is not usable. Records added later than the lists are
 * `null` or zero when they are missing or invalid, so older files stay valid.
 */
export function parseSavedAgentDockerObjects(text: string): AgentDockerObjectsState | null {
  const savedState = parseJson(text);
  if (!isJsonObject(savedState)) return null;
  const agentId = parseAgentId(savedState["agentId"]);
  const containers = parseList(savedState["containers"], parseContainerId);
  const networks = parseList(savedState["networks"], parseNetworkId);
  const volumes = parseList(savedState["volumes"], parseVolumeName);
  if (agentId === null || containers === null || networks === null || volumes === null) return null;
  return {
    agentId,
    containers,
    networks,
    volumes,
    anonymousVolumeCount: parseCount(savedState["anonymousVolumeCount"]),
    dockerBuilder: parseContainerId(savedState["dockerBuilder"]),
    workspaceDirectoryIdentity: parseIdentity(savedState["workspaceDirectoryIdentity"]),
    dockerWorkspaceVolume: parseWorkspaceVolume(savedState["dockerWorkspaceVolume"]),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseAgentId(savedId: unknown): AgentId | null {
  return typeof savedId === "string" && savedId !== "" ? agentIdFrom(savedId) : null;
}

function parseList<T>(savedList: unknown, parse: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(savedList)) return null;
  const entries: T[] = [];
  for (const entry of savedList) {
    const parsed = parse(entry);
    if (parsed === null) return null;
    entries.push(parsed);
  }
  return entries;
}

function parseCount(savedCount: unknown): number {
  return typeof savedCount === "number" && Number.isSafeInteger(savedCount) && savedCount >= 0
    ? savedCount
    : 0;
}

function parseIdentity(savedIdentity: unknown): WorkspaceDirectoryIdentity | null {
  if (!isJsonObject(savedIdentity)) return null;
  const realPath = parseAbsolutePath(savedIdentity["realPath"]);
  const device = savedIdentity["device"];
  const inode = savedIdentity["inode"];
  return realPath !== null && typeof device === "string" && typeof inode === "string"
    ? { realPath, device, inode }
    : null;
}

function parseWorkspaceVolume(savedVolume: unknown): DockerWorkspaceVolume | null {
  if (!isJsonObject(savedVolume)) return null;
  const name = parseVolumeName(savedVolume["name"]);
  const workspaceDirectory = parseAbsolutePath(savedVolume["workspaceDirectory"]);
  return name !== null && workspaceDirectory !== null ? { name, workspaceDirectory } : null;
}
