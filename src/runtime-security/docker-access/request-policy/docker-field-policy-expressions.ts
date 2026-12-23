import { isJsonObject } from "../../json-object.ts";
import type { DockerFieldPolicies, DockerFieldPolicy } from "./docker-field-policy.ts";
import { deny } from "./docker-policy-decision.ts";
import {
  mergeDockerObjectReferences,
  noDockerObjectReferences,
} from "./docker-object-references.ts";
import { collectFieldReferences, forwardFields, reviewFields } from "./request-fields.ts";

/**
 * Reusable Docker field policy expressions: accept anything, require an empty value, a string, one
 * of a list, or apply field policies to nested objects and lists.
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

function isAbsent(value: unknown): boolean {
  return value === undefined || value === null;
}

/** True for `undefined`, `null`, `false`, `""`, an empty list, or an object without fields. */
function isEmptyValue(value: unknown): boolean {
  if (isAbsent(value) || value === false || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return isJsonObject(value) && Object.keys(value).length === 0;
}
