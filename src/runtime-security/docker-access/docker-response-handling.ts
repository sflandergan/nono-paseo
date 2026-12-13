import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import { olderDockerApiVersion, REVIEWED_DOCKER_API_VERSION, type DockerApiVersion } from "./docker-api-version.ts";
import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
import type { ResolvedDockerObjects } from "./docker-object-resolution.ts";
import type { Allow } from "./docker-policy-decision.ts";
import type { DockerRequestReading } from "./docker-request-policy.ts";
import type { RouteKind } from "./docker-routes.ts";
import {
  afterContainerCreate,
  afterContainerRemove,
  filterContainerList,
} from "./policy/containers.ts";
import {
  afterNetworkCreate,
  afterNetworkRemove,
  filterNetworkInspect,
  filterNetworkList,
} from "./policy/networks.ts";
import { afterVolumeCreate, afterVolumeRemove, filterVolumeList } from "./policy/volumes.ts";
import { isJsonObject } from "./strict-json.ts";
import { parseVolumeName } from "./volume-name.ts";

/**
 * One allowed Docker client request in flight to the daemon.
 *
 * It keeps the policy reading and rewrites, the resolved Docker object IDs, and the daemon API
 * version, so the proxy forwards exactly what the Docker request policy allowed and can update the
 * agent's Docker objects from the daemon's answer.
 */
export interface ForwardedDockerRequest {
  readonly prepared: DockerRequestReading;
  readonly allowed: Allow;
  readonly resolved: ResolvedDockerObjects;
  readonly resources: AgentDockerObjects;
  readonly daemonApiVersion: DockerApiVersion;
}

/** Headers that describe one connection and are never copied between connections. */
export const HOP_BY_HOP_HEADERS: readonly string[] = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/** What the proxy does with one route's daemon response. */
interface RouteResponseHandling {
  /** The body to send back, after any filtering or capping. */
  body(forwarded: ForwardedDockerRequest, daemonBody: unknown): unknown;
  /** Updates the agent's Docker objects after a 2xx response. */
  afterSuccess(forwarded: ForwardedDockerRequest, daemonBody: unknown): Promise<void>;
}

const UNCHANGED_BODY = (_forwarded: ForwardedDockerRequest, daemonBody: unknown): unknown => daemonBody;

async function noObjectChange(): Promise<void> {}

/**
 * Response handling by route kind. A route with an entry has its whole body read and handled
 * before the reply; every other route's body is piped to the Docker client unchanged.
 */
const RESPONSE_HANDLING: Partial<Record<RouteKind, RouteResponseHandling>> = {
  version: { body: cappedVersionBody, afterSuccess: noObjectChange },
  "container-create": {
    body: UNCHANGED_BODY,
    afterSuccess: (forwarded, daemonBody) =>
      afterContainerCreate(forwarded.resources, daemonBody, forwarded.allowed.anonymousVolumes),
  },
  "network-create": {
    body: UNCHANGED_BODY,
    afterSuccess: (forwarded, daemonBody) => afterNetworkCreate(forwarded.resources, daemonBody),
  },
  "volume-create": {
    body: UNCHANGED_BODY,
    afterSuccess: (forwarded, daemonBody) => afterVolumeCreate(forwarded.resources, daemonBody),
  },
  "container-remove": {
    body: UNCHANGED_BODY,
    afterSuccess: (forwarded) => afterContainerRemove(forwarded.resources, parseContainerId(pathResourceId(forwarded))),
  },
  "network-remove": {
    body: UNCHANGED_BODY,
    afterSuccess: (forwarded) => afterNetworkRemove(forwarded.resources, parseNetworkId(pathResourceId(forwarded))),
  },
  "volume-remove": {
    body: UNCHANGED_BODY,
    afterSuccess: (forwarded) => afterVolumeRemove(forwarded.resources, parseVolumeName(pathResourceId(forwarded))),
  },
  "container-list": {
    body: (forwarded, daemonBody) => filterContainerList(daemonBody, forwarded.resources),
    afterSuccess: noObjectChange,
  },
  "network-list": {
    body: (forwarded, daemonBody) => filterNetworkList(daemonBody, forwarded.resources),
    afterSuccess: noObjectChange,
  },
  "network-inspect": {
    body: (forwarded, daemonBody) => filterNetworkInspect(daemonBody, forwarded.resources),
    afterSuccess: noObjectChange,
  },
  "volume-list": {
    body: (forwarded, daemonBody) => filterVolumeList(daemonBody, forwarded.resources),
    afterSuccess: noObjectChange,
  },
};

/** True for a route whose response body must be read whole before the reply. */
export function isBufferedRoute(route: RouteKind): boolean {
  return RESPONSE_HANDLING[route] !== undefined;
}

/** The API version the proxy advertises: the daemon's, never above the reviewed version. */
export function advertisedApiVersion(daemonApiVersion: DockerApiVersion): DockerApiVersion {
  return olderDockerApiVersion(daemonApiVersion, REVIEWED_DOCKER_API_VERSION);
}

/** Response headers without hop-by-hop headers; a ping advertises the capped version and the legacy builder. */
export function responseHeaders(headers: IncomingHttpHeaders, forwarded: ForwardedDockerRequest): OutgoingHttpHeaders {
  const result: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_BY_HOP_HEADERS.includes(name)) result[name] = value;
  }
  if (forwarded.allowed.route === "ping") {
    result["api-version"] = advertisedApiVersion(forwarded.daemonApiVersion);
    result["builder-version"] = "1";
  }
  return result;
}

/** After a 2xx response: adds created objects and removes removed ones. */
export async function afterForwardedResponse(
  forwarded: ForwardedDockerRequest,
  status: number,
  daemonBody: unknown,
): Promise<void> {
  if (status < 200 || status >= 300) return;
  await RESPONSE_HANDLING[forwarded.allowed.route]?.afterSuccess(forwarded, daemonBody);
}

/** The body to send back: listings filtered, `/version` capped, other bodies unchanged. */
export function responseBody(forwarded: ForwardedDockerRequest, daemonBody: unknown): unknown {
  return (RESPONSE_HANDLING[forwarded.allowed.route]?.body ?? UNCHANGED_BODY)(forwarded, daemonBody);
}

function cappedVersionBody(forwarded: ForwardedDockerRequest, daemonBody: unknown): unknown {
  return isJsonObject(daemonBody)
    ? { ...daemonBody, ApiVersion: advertisedApiVersion(forwarded.daemonApiVersion) }
    : daemonBody;
}

/** The full ID (container, network) or name (volume) the request path names, or `null`. */
function pathResourceId(forwarded: ForwardedDockerRequest): string | null {
  const reference = forwarded.prepared.route.reference;
  if (reference === null) return null;
  if (reference.type === "container") return forwarded.resolved.containerId(reference.value);
  if (reference.type === "network") return forwarded.resolved.network(reference.value)?.id ?? null;
  return reference.value;
}
