import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
  type DockerApiVersion,
} from "../docker-api-version.ts";
import { isJsonObject, parseStrictJson } from "../strict-json.ts";
import { parseVolumeName } from "../volume-name.ts";
import { parseDockerApiPath } from "./docker-api-path.ts";
import type { DockerFieldPolicies } from "./docker-field-policy.ts";
import { collectFieldReferences, forwardFields, reviewFields } from "./docker-field-policies.ts";
import {
  allow,
  deny,
  type Deny,
  type DockerPolicyDecision,
  type DockerRequestToForward,
} from "./docker-policy-decision.ts";
import {
  mergeDockerObjectReferences,
  noDockerObjectReferences,
  type DockerObjectReferences,
} from "./docker-object-references.ts";
import { dockerRoutePolicies } from "./docker-route-policies.ts";
import {
  dockerRoutePathsOverlap,
  matchDockerRoutePath,
  type TargetDockerObject,
} from "./docker-route-path.ts";
import type {
  DockerRequestBody,
  DockerRouteMatch,
  DockerRoutePolicy,
  ParsedDockerRequest,
  ReviewedDockerRequest,
} from "./docker-route-policy.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * The Docker request policy pipeline: match a request to a route policy, read its path, query, and
 * body, then judge it with the daemon's answers and the agent's Docker objects. Pure; the proxy
 * performs all I/O.
 */

/** Maximum byte size of a strict-JSON request body. */
export const MAX_STRICT_JSON_BODY_BYTES = 1_048_576;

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
      readonly daemonApiVersion: DockerApiVersion;
    },
  ) => ParsedDockerRequest | Deny;
  readonly judgeDockerRequest: (
    request: ParsedDockerRequest,
    agent: AgentDockerObjectsSnapshot,
    dockerObjects: ResolvedDockerObjects,
  ) => DockerPolicyDecision;
} {
  assertNoOverlappingRoutePolicies(policies);
  return {
    matchDockerRoute: (method, pathname) => matchRouteIn(policies, method, pathname),
    readDockerRequest: (matched, request) => readRequestIn(matched, request),
    judgeDockerRequest: (request, agent, dockerObjects) =>
      judgeRequestIn(request.routeMatch.policy, request, agent, dockerObjects),
  };
}

/** Matches a method and pathname to a reviewed Docker route policy, or denies the request. */
export const matchDockerRoute = defaultRequestPolicy.matchDockerRoute;

/** Reads a matched request's query, body, and Docker object references, or denies it. */
export const readDockerRequest = defaultRequestPolicy.readDockerRequest;

/** Judges a parsed request with the agent's Docker objects and the daemon's answers. */
export const judgeDockerRequest = defaultRequestPolicy.judgeDockerRequest;

function matchRouteIn(
  policies: readonly DockerRoutePolicy[],
  method: string,
  pathname: string,
): DockerRouteMatch | Deny {
  const path = parseDockerApiPath(pathname);
  if ("reason" in path) return deny(path.reason, "forbidden");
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
    if (match.outcome === "none") continue;
    if (match.outcome === "malformed") return deny(match.reason, "malformed");
    return {
      policy,
      version: path.version,
      segments: path.segments,
      targetIndex: match.targetIndex,
      target: match.target,
    };
  }
  return deny(
    `${method} /${path.segments.join("/")} is not allowed for sandboxed agents`,
    "forbidden",
  );
}

function readRequestIn(
  matched: DockerRouteMatch,
  request: {
    readonly query: URLSearchParams;
    readonly bodyText: string | null;
    readonly daemonApiVersion: DockerApiVersion;
  },
): ParsedDockerRequest | Deny {
  const unreviewed = firstUnreviewedQueryParameter(matched.policy.queryParameters, request.query);
  if (unreviewed !== null) return deny(unreviewed, "forbidden");
  const parsedBody = parseRequestBody(matched.policy.requestBody, request.bodyText);
  if ("outcome" in parsedBody) return parsedBody;
  const body = parsedBody.body;
  const references = mergeDockerObjectReferences([
    pathReferences(matched.target),
    collectFieldReferences(matched.policy.queryParameters, request.query),
    ...(body !== null && matched.policy.requestBody.kind === "json"
      ? [collectFieldReferences(matched.policy.requestBody.fields, body)]
      : []),
  ]);
  return {
    routeMatch: matched,
    forwardVersion:
      matched.version ??
      olderDockerApiVersion(REVIEWED_DOCKER_API_VERSION, request.daemonApiVersion),
    query: new URLSearchParams(request.query),
    body,
    references,
  };
}

function judgeRequestIn(
  policy: DockerRoutePolicy,
  request: ParsedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const unknown = firstUnknownReference(request.references, dockerObjects);
  if (unknown !== null) return deny(unknown, "not-found");
  const queryDenial = reviewFields(
    policy.queryParameters,
    request.query,
    "query",
    agent,
    dockerObjects,
  );
  if (queryDenial !== null) return queryDenial;
  if (request.body !== null && policy.requestBody.kind === "json") {
    const bodyDenial = reviewFields(
      policy.requestBody.fields,
      request.body,
      policy.route.name,
      agent,
      dockerObjects,
    );
    if (bodyDenial !== null) return bodyDenial;
  }
  const query = forwardFields(policy.queryParameters, request.query, dockerObjects);
  const body =
    request.body !== null && policy.requestBody.kind === "json"
      ? forwardFields(policy.requestBody.fields, request.body, dockerObjects)
      : null;
  const forward: DockerRequestToForward = {
    path: forwardPath(request.routeMatch, request.forwardVersion, dockerObjects),
    query,
    body: body === null ? null : JSON.stringify(body),
  };
  const reviewed: ReviewedDockerRequest = { routeMatch: request.routeMatch, body, query, forward };
  return policy.decide === undefined
    ? allow(forward)
    : policy.decide(reviewed, agent, dockerObjects);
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

function pathReferences(target: TargetDockerObject | null): DockerObjectReferences {
  switch (target?.kind) {
    case "container":
      return { ...noDockerObjectReferences, containers: [target.reference] };
    case "network":
      return { ...noDockerObjectReferences, networks: [target.reference] };
    case "exec":
      return { ...noDockerObjectReferences, execInstances: [target.execId] };
    case "volume": {
      const name = parseVolumeName(target.name);
      return name === null
        ? noDockerObjectReferences
        : { ...noDockerObjectReferences, volumeNames: [name] };
    }
    default:
      return noDockerObjectReferences;
  }
}

function firstUnreviewedQueryParameter(
  fields: DockerFieldPolicies,
  query: URLSearchParams,
): string | null {
  for (const name of query.keys()) {
    if (!Object.hasOwn(fields, name)) return `unreviewed parameter "${name}" is not allowed`;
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

function forwardPath(
  matched: DockerRouteMatch,
  version: DockerApiVersion,
  dockerObjects: ResolvedDockerObjects,
): string {
  const segments = matched.segments.map((segment, index) =>
    index === matched.targetIndex && matched.target !== null
      ? forwardedObjectSegment(matched.target, dockerObjects)
      : segment,
  );
  return `/v${version}/${segments.map(encodeURIComponent).join("/")}`;
}

/** The full ID of a container or network, or the unchanged name of a volume or exec instance. */
function forwardedObjectSegment(
  target: TargetDockerObject,
  dockerObjects: ResolvedDockerObjects,
): string {
  switch (target.kind) {
    case "container": {
      const id = dockerObjects.containerId(target.reference);
      if (id === null) {
        throw new Error(
          `The container reference "${target.reference}" was not resolved before it was used.`,
        );
      }
      return id;
    }
    case "network": {
      const network = dockerObjects.network(target.reference);
      if (network === null) {
        throw new Error(
          `The network reference "${target.reference}" was not resolved before it was used.`,
        );
      }
      return network.id;
    }
    case "volume":
      return target.name;
    case "exec":
      return target.execId;
  }
}

function assertNoOverlappingRoutePolicies(policies: readonly DockerRoutePolicy[]): void {
  for (let leftIndex = 0; leftIndex < policies.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < policies.length; rightIndex += 1) {
      const left = policies[leftIndex];
      const right = policies[rightIndex];
      if (!methodsOverlap(left.route.methods, right.route.methods)) continue;
      if (dockerRoutePathsOverlap(left.route.path, right.route.path)) {
        throw new Error(
          `The Docker route policies "${left.route.name}" and "${right.route.name}" can match the same request.`,
        );
      }
    }
  }
}

function methodsOverlap(left: readonly string[], right: readonly string[]): boolean {
  return left.some((method) => right.includes(method));
}
