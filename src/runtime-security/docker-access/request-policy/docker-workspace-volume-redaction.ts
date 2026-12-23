import { isJsonObject } from "../../json-object.ts";
import type { DockerWorkspaceVolume } from "../docker-workspace-mounts/docker-workspace-volume.ts";

/**
 * Keeps the Docker workspace volume out of replies: its path on the daemon and its name are
 * replaced by the workspace directory.
 */

/** A copy of a parsed daemon reply, or of any part of it, with every string redacted. */
export function redactVolume(replyJson: unknown, volume: DockerWorkspaceVolume): unknown {
  if (typeof replyJson === "string") return redactString(replyJson, volume);
  if (Array.isArray(replyJson)) return replyJson.map((entry) => redactVolume(entry, volume));
  if (!isJsonObject(replyJson)) return replyJson;
  return Object.fromEntries(
    Object.entries(replyJson).map(([key, entry]) => [key, redactVolume(entry, volume)]),
  );
}

/** Redacts a reply body, keeping it valid JSON when it is JSON. */
export function redactVolumeText(text: string, volume: DockerWorkspaceVolume): string {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return redactString(text, volume);
  }
  return JSON.stringify(redactVolume(json, volume));
}

function redactString(text: string, volume: DockerWorkspaceVolume): string {
  // A volume name holds no regular expression syntax beyond "." and "-".
  const mountpoint = new RegExp(`[^\\s,'"]*/volumes/${volume.name}/_data`, "g");
  return text
    .replace(mountpoint, () => volume.workspaceDirectory)
    .replaceAll(volume.name, () => volume.workspaceDirectory);
}
