import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import { isJsonObject } from "../strict-json.ts";
import type { DockerFieldPolicies, DockerFieldPolicy } from "./docker-field-policy.ts";
import { deny, type Deny } from "./docker-policy-decision.ts";
import {
  mergeDockerObjectReferences,
  noDockerObjectReferences,
  type DockerObjectReferences,
} from "./docker-object-references.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * The Docker field policy combinators and the three walks over reviewed request fields:
 * `collectFieldReferences`, `reviewFields`, and `forwardFields`.
 */

/** Accepts any value; used for fields that cannot reach host resources. */
export const unrestricted: DockerFieldPolicy = { review: () => null };

/** Accepts an absent field or the Docker client's empty default, such as `null`, `false`, or `[]`. */
export const mustBeEmpty: DockerFieldPolicy = {
  review: (value, field) =>
    isEmptyValue(value) ? null : deny(`${field} must be empty for sandboxed agents`, "forbidden"),
};

/** Accepts an absent field or a string. */
export const text: DockerFieldPolicy = {
  review: (value, field) =>
    isAbsent(value) || typeof value === "string"
      ? null
      : deny(`${field} must be a string`, "forbidden"),
};

/** Accepts an absent field or one of the listed strings. */
export function oneOf(allowed: readonly string[]): DockerFieldPolicy {
  const expected = allowed.map((entry) => `"${entry}"`).join(", ");
  return {
    review: (value, field) =>
      isAbsent(value) || (typeof value === "string" && allowed.includes(value))
        ? null
        : deny(`${field} must be one of ${expected}`, "forbidden"),
  };
}

/** Accepts an absent field or an object whose own fields all pass their policies. */
export function nestedFields(fields: DockerFieldPolicies): DockerFieldPolicy {
  return {
    references: (value) =>
      isJsonObject(value) ? collectFieldReferences(fields, value) : noDockerObjectReferences,
    review: (value, field, agent, dockerObjects) => {
      if (isAbsent(value)) return null;
      if (!isJsonObject(value)) return deny(`${field} must be an object`, "forbidden");
      return reviewFields(fields, value, field, agent, dockerObjects);
    },
    forward: (value, dockerObjects) =>
      isJsonObject(value) ? forwardFields(fields, value, dockerObjects) : value,
  };
}

/** Accepts an absent field or a list whose entries each pass `policy`. */
export function listOf(policy: DockerFieldPolicy): DockerFieldPolicy {
  return {
    references: (value) =>
      Array.isArray(value)
        ? mergeDockerObjectReferences(
            value.map((entry) => policy.references?.(entry) ?? noDockerObjectReferences),
          )
        : noDockerObjectReferences,
    review: (value, field, agent, dockerObjects) => {
      if (isAbsent(value)) return null;
      if (!Array.isArray(value)) return deny(`${field} must be a list`, "forbidden");
      for (const entry of value) {
        const denial = policy.review(entry, field, agent, dockerObjects);
        if (denial !== null) return denial;
      }
      return null;
    },
    forward: (value, dockerObjects) =>
      Array.isArray(value)
        ? value.map((entry) => policy.forward?.(entry, dockerObjects) ?? entry)
        : value,
  };
}

/** Applies `keyPolicy` to each key (as a string) and `valuePolicy` to each value of a map. */
export function objectKeyedBy(
  keyPolicy: DockerFieldPolicy,
  valuePolicy: DockerFieldPolicy,
): DockerFieldPolicy {
  return {
    references: (value) => {
      if (!isJsonObject(value)) return noDockerObjectReferences;
      return mergeDockerObjectReferences([
        ...Object.keys(value).map((key) => keyPolicy.references?.(key) ?? noDockerObjectReferences),
        ...Object.values(value).map(
          (entry) => valuePolicy.references?.(entry) ?? noDockerObjectReferences,
        ),
      ]);
    },
    review: (value, field, agent, dockerObjects) => {
      if (isAbsent(value)) return null;
      if (!isJsonObject(value)) return deny(`${field} must be an object`, "forbidden");
      for (const [key, entry] of Object.entries(value)) {
        const keyDenial = keyPolicy.review(key, field, agent, dockerObjects);
        if (keyDenial !== null) return keyDenial;
        const valueDenial = valuePolicy.review(entry, key, agent, dockerObjects);
        if (valueDenial !== null) return valueDenial;
      }
      return null;
    },
    forward: (value, dockerObjects) => {
      if (!isJsonObject(value)) return value;
      const forwarded = Object.create(null) as Record<string, unknown>;
      for (const [key, entry] of Object.entries(value)) {
        const forwardedKey = keyPolicy.forward?.(key, dockerObjects) ?? key;
        forwarded[String(forwardedKey)] = valuePolicy.forward?.(entry, dockerObjects) ?? entry;
      }
      return forwarded;
    },
  };
}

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

function isAbsent(value: unknown): boolean {
  return value === undefined || value === null;
}

/** True for `undefined`, `null`, `false`, `""`, an empty list, or an object without fields. */
function isEmptyValue(value: unknown): boolean {
  if (isAbsent(value) || value === false || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return isJsonObject(value) && Object.keys(value).length === 0;
}
