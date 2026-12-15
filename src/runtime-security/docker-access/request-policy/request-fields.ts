import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import type { DockerFieldPolicies, DockerFieldPolicy } from "./docker-field-policy.ts";
import { deny, type Deny } from "./docker-policy-decision.ts";
import {
  mergeDockerObjectReferences,
  noDockerObjectReferences,
  type DockerObjectReferences,
} from "./docker-object-references.ts";
import type { DockerRoutePolicy, ParsedDockerRequest } from "./docker-route-policy.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * Applies a route's Docker field policies to a request's fields: collects the Docker objects they
 * name, reviews them, and builds the values the daemon receives.
 */

/** Gathers every Docker object reference the values of the listed fields name. */
export function collectFieldReferences(
  fields: DockerFieldPolicies,
  value: URLSearchParams | Readonly<Record<string, unknown>>,
): DockerObjectReferences {
  if (value instanceof URLSearchParams) {
    return mergeDockerObjectReferences(
      [...value.entries()].map(
        ([name, entry]) =>
          fieldPolicy(fields, name)?.references?.(entry) ?? noDockerObjectReferences,
      ),
    );
  }
  return mergeDockerObjectReferences(
    Object.entries(value).map(
      ([field, entry]) =>
        fieldPolicy(fields, field)?.references?.(entry) ?? noDockerObjectReferences,
    ),
  );
}

/**
 * Reviews every request field. A body field without a policy is denied, naming the reviewed
 * spelling when it differs only by case; a query parameter without a policy is denied as
 * unreviewed. A repeated query parameter has each value reviewed separately.
 */
export function reviewFields(
  fields: DockerFieldPolicies,
  value: URLSearchParams | Readonly<Record<string, unknown>>,
  label: string,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  return value instanceof URLSearchParams
    ? reviewQueryFields(fields, value, agent, dockerObjects)
    : reviewBodyFields(fields, value, label, agent, dockerObjects);
}

/** Applies every listed field policy's `forward` and returns new field values; never mutates input. */
export function forwardFields(
  fields: DockerFieldPolicies,
  value: URLSearchParams,
  dockerObjects: ResolvedDockerObjects,
): URLSearchParams;
export function forwardFields(
  fields: DockerFieldPolicies,
  value: Readonly<Record<string, unknown>>,
  dockerObjects: ResolvedDockerObjects,
): Record<string, unknown>;
export function forwardFields(
  fields: DockerFieldPolicies,
  value: URLSearchParams | Readonly<Record<string, unknown>>,
  dockerObjects: ResolvedDockerObjects,
): URLSearchParams | Record<string, unknown> {
  return value instanceof URLSearchParams
    ? forwardQueryFields(fields, value, dockerObjects)
    : forwardBodyFields(fields, value, dockerObjects);
}

/** Reviews a parsed request's query parameters and any JSON body; `null` when every field is allowed. */
export function reviewRequestFields(
  policy: DockerRoutePolicy,
  request: ParsedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const queryDenial = reviewFields(
    policy.queryParameters,
    request.query,
    "query",
    agent,
    dockerObjects,
  );
  if (queryDenial !== null) return queryDenial;
  if (request.body === null || policy.requestBody.kind !== "json") return null;
  return reviewFields(
    policy.requestBody.fields,
    request.body,
    policy.route.name,
    agent,
    dockerObjects,
  );
}

function reviewQueryFields(
  fields: DockerFieldPolicies,
  query: URLSearchParams,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  for (const [name, entry] of query.entries()) {
    const policy = fieldPolicy(fields, name);
    if (policy === undefined)
      return deny(`unreviewed parameter "${name}" is not allowed`, "forbidden");
    const denial = policy.review(entry, name, agent, dockerObjects);
    if (denial !== null) return denial;
  }
  return null;
}

function reviewBodyFields(
  fields: DockerFieldPolicies,
  object: Readonly<Record<string, unknown>>,
  label: string,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  for (const field of Object.keys(object)) {
    const policy = fieldPolicy(fields, field);
    if (policy === undefined) return deny(unreviewedFieldReason(field, fields, label), "forbidden");
    const denial = policy.review(object[field], field, agent, dockerObjects);
    if (denial !== null) return denial;
  }
  return null;
}

function forwardQueryFields(
  fields: DockerFieldPolicies,
  query: URLSearchParams,
  dockerObjects: ResolvedDockerObjects,
): URLSearchParams {
  const forwarded = new URLSearchParams();
  for (const [name, entry] of query.entries()) {
    const value = fieldPolicy(fields, name)?.forward?.(entry, dockerObjects) ?? entry;
    if (typeof value !== "string") {
      throw new Error(`The field policy for query parameter "${name}" must forward a string.`);
    }
    forwarded.append(name, value);
  }
  return forwarded;
}

function forwardBodyFields(
  fields: DockerFieldPolicies,
  object: Readonly<Record<string, unknown>>,
  dockerObjects: ResolvedDockerObjects,
): Record<string, unknown> {
  const forwarded = Object.create(null) as Record<string, unknown>;
  for (const [field, entry] of Object.entries(object)) {
    forwarded[field] = fieldPolicy(fields, field)?.forward?.(entry, dockerObjects) ?? entry;
  }
  return forwarded;
}

function fieldPolicy(fields: DockerFieldPolicies, field: string): DockerFieldPolicy | undefined {
  return Object.hasOwn(fields, field) ? fields[field] : undefined;
}

function unreviewedFieldReason(field: string, fields: DockerFieldPolicies, label: string): string {
  const reviewed = Object.keys(fields).find((name) => name.toLowerCase() === field.toLowerCase());
  return reviewed === undefined
    ? `unreviewed field "${field}" in ${label} is not allowed`
    : `${label} field "${field}" has the wrong case; the Docker API field is "${reviewed}"`;
}
