import { isJsonObject, parseStrictJson } from "./strict-json.ts";
import {
  badRequest,
  deny,
  NO_REFERENCES,
  notFound,
  type AgentDockerObjectsView,
  type DockerDecision,
  type PreparedDockerRequest,
  type ReferenceSet,
  type ResolvedReferences,
  type RouteRule,
} from "./decisions.ts";
import { decideContainerCreate, decideExecCreate, decideNetworkCreate, decideVolumeCreate } from "./create-rules.ts";
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
  type DockerApiVersion,
} from "./docker-api-version.ts";
import {
  allowAsRequested,
  buildReferences,
  decideBuild,
  decideImageLoad,
  decideImagePull,
  decideImageRemove,
  decideImageSave,
  decideImageTag,
  decideRegistryLogin,
} from "./general-rules.ts";
import { containerCreateReferences, networkConnectReferences } from "./references.ts";
import {
  decideContainerOperation,
  decideContainerUpdate,
  decideEvents,
  decideExecOperation,
  decideExecStart,
  decideNetworkConnect,
  decideNetworkDisconnect,
  decideNetworkInspect,
  decideNetworkRemove,
  decideVolumeOperation,
} from "./resource-rules.ts";
import { matchRoute, splitApiPath, type RouteKind, type RouteMatch } from "./routes.ts";

/** Maximum byte size of a strict-JSON request body. */
export const MAX_STRICT_JSON_BODY_BYTES = 1_048_576;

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

/** Route rules by kind. A kind without a rule is refused (default deny). */
const ROUTE_RULES: Partial<Record<RouteKind, RouteRule>> = {
  ping: allowAsRequested,
  version: allowAsRequested,
  info: allowAsRequested,
  auth: decideRegistryLogin,
  "image-pull": decideImagePull,
  "image-list": allowAsRequested,
  "image-inspect": allowAsRequested,
  "image-history": allowAsRequested,
  distribution: allowAsRequested,
  "image-tag": decideImageTag,
  "image-remove": decideImageRemove,
  "image-load": decideImageLoad,
  "image-save": decideImageSave,
  build: decideBuild,
  "container-create": decideContainerCreate,
  "exec-create": decideExecCreate,
  "network-create": decideNetworkCreate,
  "volume-create": decideVolumeCreate,
  "container-list": allowAsRequested,
  "container-operation": decideContainerOperation,
  "container-archive-upload": decideContainerOperation,
  "container-update": decideContainerUpdate,
  "container-remove": decideContainerOperation,
  "exec-start": decideExecStart,
  "exec-operation": decideExecOperation,
  "network-list": allowAsRequested,
  "network-inspect": decideNetworkInspect,
  "network-remove": decideNetworkRemove,
  "network-connect": decideNetworkConnect,
  "network-disconnect": decideNetworkDisconnect,
  "volume-list": allowAsRequested,
  "volume-inspect": decideVolumeOperation,
  "volume-remove": decideVolumeOperation,
  events: decideEvents,
};

/**
 * First policy stage: decodes the path, applies the API version rules, matches a reviewed route,
 * parses a strict-JSON body, and lists the container and network names and exec instances the
 * request uses. Returns a decision instead when the request is refused or malformed at this stage.
 */
export function prepareDockerRequest(request: DockerRequest): PreparedDockerRequest | DockerDecision {
  const path = splitApiPath(request.path);
  if ("problem" in path) return deny(path.problem);
  if (path.version !== null && compareDockerApiVersions(path.version, REVIEWED_DOCKER_API_VERSION) > 0) {
    return deny(`Docker API version ${path.version} is newer than the reviewed version ${REVIEWED_DOCKER_API_VERSION}`);
  }
  const matched = matchRoute(request.method, path.segments);
  if (matched === null) {
    return deny(`${request.method} /${path.segments.join("/")} is not allowed for sandboxed agents`);
  }
  if (!matched.matched) return badRequest(matched.problem);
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

/**
 * Second policy stage: with the daemon's answers for every referenced name, applies the route's
 * rule. A name the daemon does not know is reported as not found. Pure; never performs I/O.
 */
export function decideDockerRequest(
  prepared: PreparedDockerRequest,
  resources: AgentDockerObjectsView,
  resolved: ResolvedReferences,
): DockerDecision {
  const missing = firstUnknownReference(prepared.references, resolved);
  if (missing !== null) return notFound(missing);
  const rule = ROUTE_RULES[prepared.route.kind];
  if (rule === undefined) {
    return deny(`${prepared.method} /${prepared.route.segments.join("/")} is not allowed for sandboxed agents`);
  }
  return rule(prepared, { resources, resolved });
}

/** True when the first stage already produced a decision. */
export function isDecision(value: PreparedDockerRequest | DockerDecision): value is DockerDecision {
  return "outcome" in value;
}

function parseStrictJsonBody(
  route: RouteMatch,
  raw: string | null,
): { readonly value: Record<string, unknown> | null } | DockerDecision {
  if (route.bodyHandling !== "strict-json" || raw === null || raw === "") return { value: null };
  if (Buffer.byteLength(raw, "utf8") > MAX_STRICT_JSON_BODY_BYTES) {
    return badRequest("request body exceeds the 1 MiB strict-JSON body limit");
  }
  let value: unknown;
  try {
    value = parseStrictJson(raw);
  } catch {
    return badRequest("malformed JSON request body");
  }
  return isJsonObject(value) ? { value } : badRequest("request body must be a JSON object");
}

function collectReferences(route: RouteMatch, body: Record<string, unknown> | null, query: URLSearchParams): ReferenceSet {
  const fromPath = route.reference;
  const fromRequest = bodyReferences(route.kind, body, query);
  return {
    containers: [...(fromPath?.type === "container" ? [fromPath.value] : []), ...fromRequest.containers],
    networks: [...(fromPath?.type === "network" ? [fromPath.value] : []), ...fromRequest.networks],
    execs: [...(fromPath?.type === "exec" ? [fromPath.value] : []), ...fromRequest.execs],
  };
}

/** Names used in a request's query or body, by route kind. */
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

function firstUnknownReference(references: ReferenceSet, resolved: ResolvedReferences): string | null {
  const container = references.containers.find((reference) => resolved.containerId(reference) === null);
  if (container !== undefined) return `no such container: ${container}`;
  const network = references.networks.find((reference) => resolved.network(reference) === null);
  return network === undefined ? null : `no such network: ${network}`;
}
