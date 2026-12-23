import { mkdir } from "node:fs/promises";
import type { AgentId } from "../../agent-id.ts";
import { isJsonObject } from "../../json-object.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";
import type { DockerWorkspaceMountPreparation } from "../request-policy/docker-policy-decision.ts";
import { OWNER_LABEL } from "../request-policy/owner-label.ts";
import {
  dockerWorkspaceVolumeName,
  type DockerWorkspaceVolume,
} from "./docker-workspace-volume.ts";

/** Creates what a create with Docker workspace mounts needs on the host before it is forwarded. */

export async function provisionMounts(
  daemon: DockerDaemonClient,
  objects: AgentDockerObjects,
  preparation: DockerWorkspaceMountPreparation,
): Promise<void> {
  for (const directory of preparation.directoriesToCreate) {
    await mkdir(directory, { recursive: true });
  }
  await ensureDockerWorkspaceVolume(daemon, objects);
}

/**
 * Uses an existing volume only when it is bound to the workspace directory; otherwise records the
 * volume before creating it, so clean-up always finds it.
 */
async function ensureDockerWorkspaceVolume(
  daemon: DockerDaemonClient,
  objects: AgentDockerObjects,
): Promise<void> {
  const identity = objects.workspaceDirectoryIdentity();
  if (identity === null) throw new Error("the workspace directory is not recorded");
  const volume: DockerWorkspaceVolume = {
    name: dockerWorkspaceVolumeName(objects.agentId),
    workspaceDirectory: identity.realPath,
  };
  const existing = await daemon.requestJson("GET", `/volumes/${volume.name}`);
  if (existing.reachable && existing.status === 200) {
    requireBoundTo(existing.json, volume);
    await objects.recordDockerWorkspaceVolume(volume);
    return;
  }
  if (!existing.reachable || existing.status !== 404) {
    throw daemonFailure("looking up the Docker workspace volume", existing);
  }
  await objects.recordDockerWorkspaceVolume(volume);
  const created = await daemon.requestJson(
    "POST",
    "/volumes/create",
    volumeCreateBody(objects.agentId, volume),
  );
  if (!created.reachable || created.status !== 201) {
    throw daemonFailure("creating the Docker workspace volume", created);
  }
  requireBoundTo(created.json, volume);
}

function volumeCreateBody(agentId: AgentId, volume: DockerWorkspaceVolume): string {
  return JSON.stringify({
    Name: volume.name,
    Driver: "local",
    DriverOpts: { type: "none", o: "bind", device: volume.workspaceDirectory },
    Labels: { [OWNER_LABEL]: agentId },
  });
}

function requireBoundTo(reply: unknown, volume: DockerWorkspaceVolume): void {
  const options = isJsonObject(reply) && reply["Driver"] === "local" ? reply["Options"] : null;
  const matches =
    isJsonObject(options) &&
    Object.keys(options).length === 3 &&
    options["type"] === "none" &&
    options["o"] === "bind" &&
    options["device"] === volume.workspaceDirectory;
  if (!matches) {
    throw new Error("a volume of the Docker workspace volume's name exists with other options");
  }
}
