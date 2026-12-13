import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
  type DockerApiVersion,
} from "./docker-api-version.ts";
import {
  NO_REFERENCES,
  type ReferenceSet,
  type ResolvedDockerObjects,
} from "./docker-object-resolution.ts";
import { deny, forwardUnchanged, type Deny, type DockerPolicyDecision } from "./docker-policy-decision.ts";
import { matchRoute, splitApiPath, type RouteKind, type RouteMatch } from "./docker-routes.ts";
import {
  containerCreateReferences,
  decideContainerCreate,
  decideContainerOperation,
  decideContainerUpdate,
} from "./policy/containers.ts";
import { decideDaemonInfo, decideEvents } from "./policy/daemon-info.ts";
import { decideExecCreate, decideExecOperation, decideExecStart } from "./policy/exec-instances.ts";
import {
  buildReferences,
  decideBuild,
  decideImageLoad,
  decideImagePull,
  decideImageRemove,
  decideImageSave,
  decideImageTag,
  decideRegistryLogin,
} from "./policy/images.ts";
import {
  decideNetworkConnect,
  decideNetworkCreate,
  decideNetworkDisconnect,
  decideNetworkInspect,
  decideNetworkRemove,
  networkConnectReferences,
} from "./policy/networks.ts";
import { decideVolumeCreate, decideVolumeOperation } from "./policy/volumes.ts";
import { isJsonObject, parseStrictJson } from "./strict-json.ts";

/** Maximum byte size of a strict-JSON request body. */
export const MAX_STRICT_JSON_BODY_BYTES = 1_048_576;

/** The read members of an agent's Docker objects that the Docker request policy consults. */
export type AgentDockerObjectsView = Pick<
  AgentDockerObjects,
  "agentId" | "hasContainer" | "hasNetwork" | "hasVolume"
>;

/** One Docker HTTP request as the proxy read it. */
export interface DockerRequest {
  readonly method: string;
  /** Path without query string; may start with `/vX.Y`. */
  readonly path: string;
  readonly query: URLSearchParams;
  /** Raw body text of a strict-JSON route; `null` otherwise. */
  readonly body: string | null;
  /** The daemon's maximum API version, from its `/_ping` `Api-Version` header. */
  readonly daemonApiVersion: DockerApiVersion;
}

/** A request whose path, version, body, and references passed the first policy stage. */
export interface DockerRequestReading {
  readonly method: string;
  readonly route: RouteMatch;
  /** The API version the request is forwarded at. */
  readonly forwardVersion: string;
  readonly query: URLSearchParams;
  /** The strictly parsed body of a strict-JSON route, or `null` when it has none. */
  readonly body: Record<string, unknown> | null;
  readonly references: ReferenceSet;
}

/** Decides one read request of a given route kind. */
export type RouteRule = (
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
) => DockerPolicyDecision;

/** Route rules by kind. A kind without a rule is refused (default deny). */
const ROUTE_RULES: Partial<Record<RouteKind, RouteRule>> = {
  ping: decideDaemonInfo,
  version: decideDaemonInfo,
  info: decideDaemonInfo,
  auth: decideRegistryLogin,
  "image-pull": decideImagePull,
  "image-list": forwardUnchanged,
  "image-inspect": forwardUnchanged,
  "image-history": forwardUnchanged,
  distribution: forwardUnchanged,
  "image-tag": decideImageTag,
  "image-remove": decideImageRemove,
  "image-load": decideImageLoad,
  "image-save": decideImageSave,
  build: decideBuild,
  "container-create": decideContainerCreate,
  "exec-create": decideExecCreate,
  "network-create": decideNetworkCreate,
  "volume-create": decideVolumeCreate,
  "container-list": forwardUnchanged,
  "container-operation": decideContainerOperation,
  "container-archive-upload": decideContainerOperation,
  "container-update": decideContainerUpdate,
  "container-remove": decideContainerOperation,
  "exec-start": decideExecStart,
  "exec-operation": decideExecOperation,
  "network-list": forwardUnchanged,
  "network-inspect": decideNetworkInspect,
  "network-remove": decideNetworkRemove,
  "network-connect": decideNetworkConnect,
  "network-disconnect": decideNetworkDisconnect,
  "volume-list": forwardUnchanged,
  "volume-inspect": decideVolumeOperation,
  "volume-remove": decideVolumeOperation,
  events: decideEvents,
};

/**
 * First policy stage: decodes the path, applies the API version rules, matches a reviewed route,
 * parses a strict-JSON body, and lists the container and network references and exec instances the
 * request uses. Denies the request when it is refused or malformed at this stage.
 */
export function readDockerRequest(request: DockerRequest): DockerRequestReading | Deny {
  const path = splitApiPath(request.path);
  if ("denial" in path) return deny(path.denial, "forbidden");
  if (path.version !== null && compareDockerApiVersions(path.version, REVIEWED_DOCKER_API_VERSION) > 0) {
    return deny(
      `Docker API version ${path.version} is newer than the reviewed version ${REVIEWED_DOCKER_API_VERSION}`,
      "forbidden",
    );
  }
  const matched = matchRoute(request.method, path.segments);
  if (matched === null) {
    return deny(`${request.method} /${path.segments.join("/")} is not allowed for sandboxed agents`, "forbidden");
  }
  if (!matched.matched) return deny(matched.denial, "malformed");
  const route = matched.route;
  const body = parseStrictJsonBody(route, request.body);
  if ("outcome" in body) return body;
  return {
    method: request.method,
    route,
    forwardVersion: path.version ?? olderDockerApiVersion(REVIEWED_DOCKER_API_VERSION, request.daemonApiVersion),
    query: request.query,
    body: body.value,
    references: collectReferences(route, body.value, request.query),
  };
}

/** True when the first stage already denied the request. */
export function isDenied(value: DockerRequestReading | DockerPolicyDecision): value is Deny {
  return "outcome" in value;
}

/**
 * Second policy stage: with the daemon's answers for every referenced name, applies the route's
 * rule. A reference the daemon does not know is denied as not found. Pure; never performs I/O.
 */
export function judgeDockerRequest(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
): DockerPolicyDecision {
  const missing = firstUnknownReference(reading.references, resolved);
  if (missing !== null) return deny(missing, "not-found");
  const rule = ROUTE_RULES[reading.route.kind];
  if (rule === undefined) {
    return deny(`${reading.method} /${reading.route.segments.join("/")} is not allowed for sandboxed agents`, "forbidden");
  }
  return rule(reading, objects, resolved);
}

function parseStrictJsonBody(
  route: RouteMatch,
  raw: string | null,
): { readonly value: Record<string, unknown> | null } | Deny {
  if (route.bodyHandling !== "strict-json" || raw === null || raw === "") return { value: null };
  if (Buffer.byteLength(raw, "utf8") > MAX_STRICT_JSON_BODY_BYTES) {
    return deny("request body exceeds the 1 MiB strict-JSON body limit", "malformed");
  }
  let value: unknown;
  try {
    value = parseStrictJson(raw);
  } catch {
    return deny("malformed JSON request body", "malformed");
  }
  return isJsonObject(value) ? { value } : deny("request body must be a JSON object", "malformed");
}

function collectReferences(route: RouteMatch, body: Record<string, unknown> | null, query: URLSearchParams): ReferenceSet {
  const fromPath = route.reference;
  const fromRequest = bodyReferences(route.kind, body, query);
  return {
    containers: [...(fromPath?.type === "container" ? [fromPath.value] : []), ...fromRequest.containers],
    networks: [...(fromPath?.type === "network" ? [fromPath.value] : []), ...fromRequest.networks],
    execs: [...(fromPath?.type === "exec" ? [fromPath.value] : []), ...fromRequest.execs],
    unknownContainers: fromRequest.unknownContainers,
    unknownNetworks: fromRequest.unknownNetworks,
  };
}

/** References used in a request's query or body, by route kind. */
function bodyReferences(kind: RouteKind, body: Record<string, unknown> | null, query: URLSearchParams): ReferenceSet {
  switch (kind) {
    case "build":
      return buildReferences(query);
    case "container-create":
      return containerCreateReferences(body);
    case "network-connect":
    case "network-disconnect":
      return networkConnectReferences(body);
    default:
      return NO_REFERENCES;
  }
}

function firstUnknownReference(
  references: ReferenceSet,
  resolved: ResolvedDockerObjects,
): string | null {
  const container = references.containers.find(
    (reference) => resolved.containerId(reference) === null,
  );
  if (container !== undefined) return `no such container: ${container}`;
  const unknownContainer = references.unknownContainers[0];
  if (unknownContainer !== undefined) return `no such container: ${unknownContainer}`;
  const network = references.networks.find((reference) => resolved.network(reference) === null);
  if (network !== undefined) return `no such network: ${network}`;
  const unknownNetwork = references.unknownNetworks[0];
  return unknownNetwork === undefined ? null : `no such network: ${unknownNetwork}`;
}
