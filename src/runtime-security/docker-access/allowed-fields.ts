import { isJsonObject } from "./strict-json.ts";
import { parseContainerId } from "./docker-object-id.ts";
import type { AgentDockerObjectsView } from "./docker-request-policy.ts";

/** Checks one field value; returns a denial reason, or `null` when the value is acceptable. */
export type AllowedFieldCheck = (value: unknown, field: string, objects: AgentDockerObjectsView) => string | null;

/** The reviewed fields of one JSON object, keyed by the Docker API's exact field name. */
export type AllowedFieldTable = Readonly<Record<string, AllowedFieldCheck>>;

/**
 * Checks every field of `object` against its reviewed rule. A field without a rule is refused;
 * when it differs from a reviewed field only by case, the reason names the reviewed spelling,
 * because the daemon would read the two spellings differently.
 */
export function checkAllowedFields(
  object: Record<string, unknown>,
  table: AllowedFieldTable,
  label: string,
  objects: AgentDockerObjectsView,
): string | null {
  for (const field of Object.keys(object)) {
    const check = Object.hasOwn(table, field) ? table[field] : undefined;
    if (check === undefined) return unreviewedFieldReason(field, table, label);
    const denial = check(object[field], field, objects);
    if (denial !== null) return denial;
  }
  return null;
}

/** Accepts any value; used for fields that cannot reach host resources. */
export const anyValue: AllowedFieldCheck = () => null;

/** Accepts only an absent field or the Docker client's empty default (`null`, `false`, `""`, `[]`, `{}`). */
export const mustBeEmpty: AllowedFieldCheck = (value, field) =>
  isEmptyValue(value) ? null : `${field} must be empty for sandboxed agents`;

/** Accepts an absent field or a string. */
export const stringValue: AllowedFieldCheck = (value, field) =>
  value === undefined || value === null || typeof value === "string" ? null : `${field} must be a string`;

/** Accepts an absent field or one of the listed strings. */
export function oneOf(allowed: readonly string[]): AllowedFieldCheck {
  return (value, field) =>
    value === undefined || value === null || (typeof value === "string" && allowed.includes(value))
      ? null
      : `${field} must be one of ${allowed.map((entry) => `"${entry}"`).join(", ")}`;
}

/** Accepts an absent field or an object whose own fields pass `table`. */
export function objectWith(table: AllowedFieldTable): AllowedFieldCheck {
  return (value, field, objects) => {
    if (value === undefined || value === null) return null;
    return isJsonObject(value) ? checkAllowedFields(value, table, field, objects) : `${field} must be an object`;
  };
}

/** Accepts an absent field or a list whose entries each pass `check`. */
export function listOf(check: AllowedFieldCheck): AllowedFieldCheck {
  return (value, field, objects) => {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value)) return `${field} must be a list`;
    for (const entry of value) {
      const denial = check(entry, field, objects);
      if (denial !== null) return denial;
    }
    return null;
  };
}

/**
 * A `<container>[:<suffix>]` entry, already rewritten to a full ID, naming one of the agent's
 * containers. Shared by container links, volumes-from entries, and network endpoint links.
 */
export const agentContainerEntry: AllowedFieldCheck = (value, field, objects) => {
  const source = typeof value === "string" ? (value.split(":")[0] ?? "") : "";
  const id = parseContainerId(source);
  return id !== null && objects.hasContainer(id) ? null : `${field} names container "${source}", which does not belong to this agent`;
};

/** Returns a denial reason for the first query parameter outside `allowed`, or `null`. */
export function unreviewedParameter(query: URLSearchParams, allowed: readonly string[]): string | null {
  for (const name of query.keys()) {
    if (!allowed.includes(name)) return `unreviewed parameter "${name}" is not allowed`;
  }
  return null;
}

/** True for `undefined`, `null`, `false`, `""`, an empty list, or an object without fields. */
function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return isJsonObject(value) && Object.keys(value).length === 0;
}

function unreviewedFieldReason(field: string, table: AllowedFieldTable, label: string): string {
  const reviewed = Object.keys(table).find((name) => name.toLowerCase() === field.toLowerCase());
  return reviewed === undefined
    ? `unreviewed field "${field}" in ${label} is not allowed`
    : `${label} field "${field}" has the wrong case; the Docker API field is "${reviewed}"`;
}
