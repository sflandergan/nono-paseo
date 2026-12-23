import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { isJsonObject } from "../../json-object.ts";
import { isOk } from "../docker-daemon-answer.ts";
import { readBody } from "../docker-daemon-client.ts";
import { parseContainerId } from "../docker-object-id.ts";
import type { DockerWorkspaceVolume } from "../docker-workspace-mounts/docker-workspace-volume.ts";
import { isAgentContainer } from "../request-policy/agent-docker-object-checks.ts";
import {
  inspectWithHostBinds,
  listRowWithHostBinds,
  usesVolume,
} from "../request-policy/docker-workspace-mount-reply.ts";
import {
  redactVolume,
  redactVolumeText,
} from "../request-policy/docker-workspace-volume-redaction.ts";
import {
  daemonReplyBodyText,
  parseDaemonReplyBody,
  type DaemonReplyBody,
} from "./daemon-reply-body.ts";
import type { DockerProxyContext } from "./docker-proxy-context.ts";
import { BUFFERED_RESPONSE_LIMIT_BYTES } from "./proxy-body.ts";

/**
 * Rewrites the daemon replies that can show the Docker workspace volume: container inspect, list,
 * and wait, and every error reply.
 */

const ROUTES_SHOWING_VOLUMES: readonly string[] = [
  "container-inspect",
  "container-list",
  "container-wait",
];

/**
 * The volume to hide from this reply, or `null` when the reply cannot show it.
 *
 * When an agent bind-mounts a path in its workspace directory, the proxy forwards the request with
 * a mount of the Docker workspace volume instead, so Docker only knows the volume. Replies undo
 * that swap: container inspect and list show the bind mounts the agent requested, and any other
 * mention of the volume's name or its path on the daemon becomes the workspace directory.
 *
 * A few routes show the volume in their usual reply. An error reply can show it on any route: when
 * a mount fails, for example on container start, Docker's message quotes the volume, which the
 * agent never asked for and would not recognise.
 */
export function volumeToHide(
  routeName: string,
  status: number,
  context: DockerProxyContext,
): DockerWorkspaceVolume | null {
  const shows = isErrorReply(status) || ROUTES_SHOWING_VOLUMES.includes(routeName);
  return shows ? context.objects.dockerWorkspaceVolume() : null;
}

export async function hideVolume(
  body: DaemonReplyBody,
  routeName: string,
  volume: DockerWorkspaceVolume,
  context: DockerProxyContext,
): Promise<DaemonReplyBody> {
  if (body.kind === "text") return redactReplyBody(body, volume);
  const json = await withHostBinds(body.json, routeName, volume, context);
  return redactReplyBody({ kind: "json", json }, volume);
}

/** The body with the volume's name and path replaced by the workspace directory. */
export function redactReplyBody(
  body: DaemonReplyBody,
  volume: DockerWorkspaceVolume,
): DaemonReplyBody {
  return body.kind === "json"
    ? { kind: "json", json: redactVolume(body.json, volume) }
    : { kind: "text", text: redactVolumeText(body.text, volume) };
}

/** Sends the headers at once, then the whole rewritten body; a held wait needs its headers first. */
export async function relayHidingVolume(
  daemonResponse: IncomingMessage,
  res: ServerResponse,
  reply: {
    readonly status: number;
    readonly headers: OutgoingHttpHeaders;
    readonly routeName: string;
    readonly volume: DockerWorkspaceVolume;
  },
  context: DockerProxyContext,
): Promise<void> {
  const { "content-length": _length, ...headers } = reply.headers;
  res.writeHead(reply.status, headers);
  res.flushHeaders();
  const received = parseDaemonReplyBody(
    await readBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES),
  );
  const shown = await hideVolume(received, reply.routeName, reply.volume, context);
  res.end(daemonReplyBodyText(shown));
}

function isErrorReply(status: number): boolean {
  return status >= 400;
}

async function withHostBinds(
  json: unknown,
  routeName: string,
  volume: DockerWorkspaceVolume,
  context: DockerProxyContext,
): Promise<unknown> {
  if (routeName === "container-inspect") return inspectWithHostBinds(json, volume);
  if (routeName !== "container-list" || !Array.isArray(json)) return json;
  const agent = context.objects.snapshot();
  return Promise.all(
    json.map(async (row: unknown) => {
      if (!isJsonObject(row) || !isAgentContainer(row["Id"], agent)) return row;
      if (!usesVolume(row, volume)) return row;
      return listRowWithHostBinds(row, await requestedMounts(row["Id"], context), volume);
    }),
  );
}

/** List rows omit the subpath, so it comes from the container's inspect reply. */
async function requestedMounts(id: unknown, context: DockerProxyContext): Promise<unknown> {
  const containerId = parseContainerId(id);
  if (containerId === null) return undefined;
  const answer = await context.daemon.requestJson("GET", `/containers/${containerId}/json`);
  if (!isOk(answer) || !isJsonObject(answer.json)) return undefined;
  const hostConfig = answer.json["HostConfig"];
  return isJsonObject(hostConfig) ? hostConfig["Mounts"] : undefined;
}
