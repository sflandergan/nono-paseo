import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
  type DockerApiVersion,
} from "../docker-api-version.ts";
import { isJsonObject, parseStrictJson } from "../strict-json.ts";
import { parseVolumeName } from "../volume-name.ts";
import type { DockerFieldPolicies } from "./docker-field-policy.ts";
import { collectFieldReferences, forwardFields, reviewFields } from "./docker-field-policies.ts";
import {
  matchPathTemplate,
  pathTemplatesOverlap,
  splitDockerPath,
  type DockerObjectInPath,
} from "./docker-path.ts";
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
import type {
  DockerRequestBody,
  DockerRoutePolicy,
  MatchedRoute,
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
  readonly matchDockerRoute: (method: string, pathname: string) => MatchedRoute | Deny;
  readonly readDockerRequest: (
    matched: MatchedRoute,
    request: {
      readonly query: URLSearchParams;
      readonly bodyText: string | null;
      readonly daemonApiVersion: DockerApiVersion;
    },
  ) => ParsedDockerRequest | Deny;
  readonly judgeDockerRequest: (
    parsed: ParsedDockerRequest,
    agent: AgentDockerObjectsSnapshot,
    resolved: ResolvedDockerObjects,
  ) => DockerPolicyDecision;
} {
  assertNoOverlappingRoutePolicies(policies);
  return {
    matchDockerRoute: (method, pathname) => matchRouteIn(policies, method, pathname),
    readDockerRequest: (matched, request) => readRequestIn(matched, request),
    judgeDockerRequest: (parsed, agent, resolved) =>
      judgeRequestIn(parsed.matched.policy, parsed, agent, resolved),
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
): MatchedRoute | Deny {
  const path = splitDockerPath(pathname);
  if ("denial" in path) return deny(path.denial, "forbidden");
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
    const match = matchPathTemplate(policy.route.path, path.segments);
    if (match.outcome === "none") continue;
    if (match.outcome === "denial") return deny(match.denial, "malformed");
    return {
      policy,
      version: path.version,
      segments: path.segments,
      objectIndex: match.objectIndex,
      objectInPath: match.objectInPath,
    };
  }
  return deny(
    `${method} /${path.segments.join("/")} is not allowed for sandboxed agents`,
    "forbidden",
  );
}

function readRequestIn(
  matched: MatchedRoute,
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
    pathReferences(matched.objectInPath),
    collectFieldReferences(matched.policy.queryParameters, request.query),
    ...(body !== null && matched.policy.requestBody.kind === "json"
      ? [collectFieldReferences(matched.policy.requestBody.fields, body)]
      : []),
  ]);
  return {
    matched,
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
  parsed: ParsedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  resolved: ResolvedDockerObjects,
): DockerPolicyDecision {
  const unknown = firstUnknownReference(parsed.references, resolved);
  if (unknown !== null) return deny(unknown, "not-found");
  const queryDenial = reviewFields(policy.queryParameters, parsed.query, "query", agent, resolved);
  if (queryDenial !== null) return queryDenial;
  if (parsed.body !== null && policy.requestBody.kind === "json") {
    const bodyDenial = reviewFields(
      policy.requestBody.fields,
      parsed.body,
      policy.route.name,
      agent,
      resolved,
    );
    if (bodyDenial !== null) return bodyDenial;
  }
  const query = forwardFields(policy.queryParameters, parsed.query, resolved);
  const body =
    parsed.body !== null && policy.requestBody.kind === "json"
      ? forwardFields(policy.requestBody.fields, parsed.body, resolved)
      : null;
  const forward: DockerRequestToForward = {
    path: forwardPath(parsed.matched, parsed.forwardVersion, resolved),
    query,
    body: body === null ? null : JSON.stringify(body),
  };
  const reviewed: ReviewedDockerRequest = { matched: parsed.matched, body, query, forward };
  return policy.decide === undefined ? allow(forward) : policy.decide(reviewed, agent, resolved);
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

function pathReferences(object: DockerObjectInPath | null): DockerObjectReferences {
  switch (object?.kind) {
    case "container":
      return { ...noDockerObjectReferences, containers: [object.reference] };
    case "network":
      return { ...noDockerObjectReferences, networks: [object.reference] };
    case "exec":
      return { ...noDockerObjectReferences, execInstances: [object.execId] };
    case "volume": {
      const name = parseVolumeName(object.name);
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
  resolved: ResolvedDockerObjects,
): string | null {
  const container = references.containers.find(
    (reference) => resolved.containerId(reference) === null,
  );
  if (container !== undefined) return `no such container: ${container}`;
  const network = references.networks.find((reference) => resolved.network(reference) === null);
  if (network !== undefined) return `no such network: ${network}`;
  const execInstance = references.execInstances.find(
    (execId) => resolved.execInstance(execId) === null,
  );
  return execInstance === undefined ? null : `no such exec instance: ${execInstance}`;
}

function forwardPath(
  matched: MatchedRoute,
  version: DockerApiVersion,
  resolved: ResolvedDockerObjects,
): string {
  const segments = matched.segments.map((segment, index) =>
    index === matched.objectIndex && matched.objectInPath !== null
      ? forwardedObjectSegment(matched.objectInPath, resolved)
      : segment,
  );
  return `/v${version}/${segments.map(encodeURIComponent).join("/")}`;
}

/** The full ID of a container or network, or the unchanged name of a volume or exec instance. */
function forwardedObjectSegment(
  object: DockerObjectInPath,
  resolved: ResolvedDockerObjects,
): string {
  switch (object.kind) {
    case "container": {
      const id = resolved.containerId(object.reference);
      if (id === null) {
        throw new Error(
          `The container reference "${object.reference}" was not resolved before it was used.`,
        );
      }
      return id;
    }
    case "network": {
      const network = resolved.network(object.reference);
      if (network === null) {
        throw new Error(
          `The network reference "${object.reference}" was not resolved before it was used.`,
        );
      }
      return network.id;
    }
    case "volume":
      return object.name;
    case "exec":
      return object.execId;
  }
}

function assertNoOverlappingRoutePolicies(policies: readonly DockerRoutePolicy[]): void {
  for (let leftIndex = 0; leftIndex < policies.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < policies.length; rightIndex += 1) {
      const left = policies[leftIndex];
      const right = policies[rightIndex];
      if (!methodsOverlap(left.route.methods, right.route.methods)) continue;
      if (pathTemplatesOverlap(left.route.path, right.route.path)) {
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
