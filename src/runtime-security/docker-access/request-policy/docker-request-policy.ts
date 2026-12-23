import { isJsonObject } from "../../json-object.ts";
import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
  type DockerApiVersion,
} from "../docker-api-version.ts";
import { BUILDX_BUILDER_NAME } from "../docker-builder/buildx-builder-name.ts";
import { parseStrictJson } from "../strict-json.ts";
import { parseDockerApiPath } from "./docker-api-path.ts";
import type { DockerFieldPolicies } from "./docker-field-policy.ts";
import { forwardPath } from "./docker-forward-path.ts";
import { collectFieldReferences, forwardFields, reviewRequestFields } from "./request-fields.ts";
import {
  allow,
  deny,
  isDeny,
  type Deny,
  type DockerPolicyDecision,
  type DockerRequestToForward,
} from "./docker-policy-decision.ts";
import {
  mergeDockerObjectReferences,
  type DockerObjectReferences,
} from "./docker-object-references.ts";
import { dockerRoutePolicies } from "./docker-route-policies.ts";
import { dockerObjectReferencesInPath, matchDockerRoutePath } from "./docker-route-path.ts";
import {
  assertNoOverlappingRoutePolicies,
  type DockerRequestBody,
  type DockerRequest,
  type DockerRouteMatch,
  type DockerRoutePolicy,
  type ReviewedDockerRequest,
} from "./docker-route-policy.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * The Docker request policy pipeline: match a request to a route policy, read its path, query, and
 * body, then judge it with the daemon's API version, the daemon's answers, and the agent's Docker
 * objects. Pure; the proxy performs all I/O.
 */

/** Maximum byte size of a strict-JSON request body. */
export const MAX_STRICT_JSON_BODY_BYTES = 1_048_576;

/** The daemon's own BuildKit is reached over these paths; they stay refused (ADR 0004). */
const BUILDKIT_TUNNEL_SEGMENTS: readonly string[] = ["grpc", "session"];

const BUILDKIT_HINT = `BuildKit builds run in the agent's own Docker builder, so build with the "${BUILDX_BUILDER_NAME}" builder (docker buildx build --builder ${BUILDX_BUILDER_NAME})`;

/**
 * The default policy pipeline over the reviewed registry; the exported stages below project from it.
 */
const defaultRequestPolicy = createDockerRequestPolicy(dockerRoutePolicies);

/**
 * Creates the three policy stages over a route-policy registry. Throws when two policies could
 * match one request, because a request must never have two possible rules.
 */
export function createDockerRequestPolicy(policies: readonly DockerRoutePolicy[]): {
  readonly matchDockerRoute: (method: string, pathname: string) => DockerRouteMatch | Deny;
  readonly readDockerRequest: (
    matched: DockerRouteMatch,
    request: {
      readonly query: URLSearchParams;
      readonly bodyText: string | null;
    },
  ) => DockerRequest | Deny;
  readonly judgeDockerRequest: (
    request: DockerRequest,
    agent: AgentDockerObjectsSnapshot,
    dockerObjects: ResolvedDockerObjects,
    daemonApiVersion: DockerApiVersion,
  ) => DockerPolicyDecision;
} {
  assertNoOverlappingRoutePolicies(policies);
  return {
    matchDockerRoute: (method, pathname) => matchRouteIn(policies, method, pathname),
    readDockerRequest: (matched, request) => readRequestIn(matched, request),
    judgeDockerRequest: (request, agent, dockerObjects, daemonApiVersion) =>
      judgeRequestIn(request.routeMatch.policy, request, agent, dockerObjects, daemonApiVersion),
  };
}

/** Matches a method and pathname to a reviewed Docker route policy, or denies the request. */
export const matchDockerRoute = defaultRequestPolicy.matchDockerRoute;

/**
 * Reads a matched request's query, body, and Docker object references, or denies it; it needs
 * nothing from the daemon, so invalid requests are refused even when the daemon is unreachable.
 */
export const readDockerRequest = defaultRequestPolicy.readDockerRequest;

/**
 * Judges a parsed request with the agent's Docker objects, the daemon's answers, and its API
 * version; an unversioned request is forwarded at the daemon's version when it is older.
 */
export const judgeDockerRequest = defaultRequestPolicy.judgeDockerRequest;

function matchRouteIn(
  policies: readonly DockerRoutePolicy[],
  method: string,
  pathname: string,
): DockerRouteMatch | Deny {
  const path = parseDockerApiPath(pathname);
  if ("reason" in path) return deny(path.reason, "forbidden");
  // Docker clients negotiate their API version from `/_ping` and `/version`, which the proxy caps
  // at the reviewed version (see `daemon-route-policies.ts`), so only a client that forces a newer
  // version — for example with `DOCKER_API_VERSION` — reaches this refusal.
  if (
    path.version !== null &&
    compareDockerApiVersions(path.version, REVIEWED_DOCKER_API_VERSION) > 0
  ) {
    return deny(
      `Docker API version ${path.version} is newer than the reviewed version ${REVIEWED_DOCKER_API_VERSION}`,
      "forbidden",
    );
  }
  for (const policy of policies) {
    if (!policy.route.methods.includes(method)) continue;
    const match = matchDockerRoutePath(policy.route.path, path.segments);
    if (match.kind === "unmatched") continue;
    if (match.kind === "malformed") return deny(match.reason, "malformed");
    return {
      policy,
      version: path.version,
      segments: path.segments,
      targetIndex: match.targetIndex,
      target: match.target,
    };
  }
  const description = `${method} /${path.segments.join("/")} is not allowed for sandboxed agents`;
  return deny(
    isBuildKitTunnel(path.segments) ? `${description}; ${BUILDKIT_HINT}` : description,
    "forbidden",
  );
}

function readRequestIn(
  matched: DockerRouteMatch,
  request: {
    readonly query: URLSearchParams;
    readonly bodyText: string | null;
  },
): DockerRequest | Deny {
  const unknown = firstUnknownQueryParameter(matched.policy.queryParameters, request.query);
  if (unknown !== null) return deny(unknown, "forbidden");
  const bodyRead = parseRequestBody(matched.policy.requestBody, request.bodyText);
  if (isDeny(bodyRead)) return bodyRead;
  const body = bodyRead.body;
  const references = mergeDockerObjectReferences([
    dockerObjectReferencesInPath(matched.target),
    collectFieldReferences(matched.policy.queryParameters, request.query),
    ...(body !== null && matched.policy.requestBody.kind === "json"
      ? [collectFieldReferences(matched.policy.requestBody.fields, body)]
      : []),
  ]);
  return {
    routeMatch: matched,
    query: new URLSearchParams(request.query),
    body,
    references,
  };
}

function judgeRequestIn(
  policy: DockerRoutePolicy,
  request: DockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
  daemonApiVersion: DockerApiVersion,
): DockerPolicyDecision {
  const unknown = firstUnknownReference(request.references, dockerObjects);
  if (unknown !== null) return deny(unknown, "not-found");
  const fieldDenial = reviewRequestFields(policy, request, agent, dockerObjects);
  if (fieldDenial !== null) return fieldDenial;
  const query = forwardFields(policy.queryParameters, request.query, dockerObjects);
  const body =
    request.body !== null && policy.requestBody.kind === "json"
      ? forwardFields(policy.requestBody.fields, request.body, dockerObjects)
      : null;
  // An unversioned request is forwarded at the daemon's API version when that is older than the
  // Reviewed Docker API version; a versioned request keeps the version the client asked for.
  const forwardVersion =
    request.routeMatch.version ??
    olderDockerApiVersion(REVIEWED_DOCKER_API_VERSION, daemonApiVersion);
  const forward: DockerRequestToForward = {
    path: forwardPath(request.routeMatch, forwardVersion, dockerObjects),
    query,
    body: body === null ? null : JSON.stringify(body),
  };
  const reviewed: ReviewedDockerRequest = { routeMatch: request.routeMatch, body, query, forward };
  return policy.decide === undefined
    ? allow(forward)
    : policy.decide(reviewed, agent, dockerObjects, daemonApiVersion);
}

function parseRequestBody(
  requestBody: DockerRequestBody,
  raw: string | null,
): { readonly body: Record<string, unknown> | null } | Deny {
  if (requestBody.kind !== "json" || raw === null || raw === "") return { body: null };
  if (Buffer.byteLength(raw, "utf8") > MAX_STRICT_JSON_BODY_BYTES) {
    return deny("request body exceeds the 1 MiB strict-JSON body limit", "malformed");
  }
  let value: unknown;
  try {
    value = parseStrictJson(raw);
  } catch {
    return deny("malformed JSON request body", "malformed");
  }
  return isJsonObject(value)
    ? { body: value }
    : deny("request body must be a JSON object", "malformed");
}

function firstUnknownQueryParameter(
  fields: DockerFieldPolicies,
  query: URLSearchParams,
): string | null {
  for (const name of query.keys()) {
    if (!Object.hasOwn(fields, name)) return `unknown parameter "${name}" is not allowed`;
  }
  return null;
}

function firstUnknownReference(
  references: DockerObjectReferences,
  dockerObjects: ResolvedDockerObjects,
): string | null {
  const container = references.containers.find(
    (reference) => dockerObjects.containerId(reference) === null,
  );
  if (container !== undefined) return `no such container: ${container}`;
  const network = references.networks.find(
    (reference) => dockerObjects.network(reference) === null,
  );
  if (network !== undefined) return `no such network: ${network}`;
  const execInstance = references.execInstances.find(
    (execId) => dockerObjects.execInstance(execId) === null,
  );
  return execInstance === undefined ? null : `no such exec instance: ${execInstance}`;
}

function isBuildKitTunnel(segments: readonly string[]): boolean {
  return segments.length === 1 && BUILDKIT_TUNNEL_SEGMENTS.includes(segments[0]);
}
