import { isJsonObject } from "./checked-json.ts";
import type { AgentDockerObjectsView } from "./decisions.ts";

/** Checks one field value; returns a refusal reason, or `null` when the value is acceptable. */
export type FieldRule = (value: unknown, field: string, resources: AgentDockerObjectsView) => string | null;

/** The reviewed fields of one JSON object, keyed by the Docker API's exact field name. */
export type FieldRules = Readonly<Record<string, FieldRule>>;

/**
 * Checks every field of `object` against its reviewed rule. A field without a rule is refused;
 * when it differs from a reviewed field only by case, the reason names the reviewed spelling,
 * because the daemon would read the two spellings differently.
 */
export function checkFields(
  object: Record<string, unknown>,
  rules: FieldRules,
  label: string,
  resources: AgentDockerObjectsView,
): string | null {
  for (const field of Object.keys(object)) {
    const rule = Object.hasOwn(rules, field) ? rules[field] : undefined;
    if (rule === undefined) return unreviewedFieldReason(field, rules, label);
    const problem = rule(object[field], field, resources);
    if (problem !== null) return problem;
  }
  return null;
}

/** Accepts any value; used for fields that cannot reach host resources. */
export const anyValue: FieldRule = () => null;

/** Accepts only an absent field or the Docker client's empty default (`null`, `false`, `""`, `[]`, `{}`). */
export const mustBeEmpty: FieldRule = (value, field) =>
  isEmptyValue(value) ? null : `${field} must be empty for sandboxed agents`;

/** Accepts an absent field or a string. */
export const stringValue: FieldRule = (value, field) =>
  value === undefined || value === null || typeof value === "string" ? null : `${field} must be a string`;

/** Accepts an absent field or one of the listed strings. */
export function oneOf(allowed: readonly string[]): FieldRule {
  return (value, field) =>
    value === undefined || value === null || (typeof value === "string" && allowed.includes(value))
      ? null
      : `${field} must be one of ${allowed.map((entry) => `"${entry}"`).join(", ")}`;
}

/** Accepts an absent field or an object whose own fields pass `rules`. */
export function objectWith(rules: FieldRules): FieldRule {
  return (value, field, resources) => {
    if (value === undefined || value === null) return null;
    return isJsonObject(value) ? checkFields(value, rules, field, resources) : `${field} must be an object`;
  };
}

/** Accepts an absent field or a list whose entries each pass `rule`. */
export function listOf(rule: FieldRule): FieldRule {
  return (value, field, resources) => {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value)) return `${field} must be a list`;
    for (const entry of value) {
      const problem = rule(entry, field, resources);
      if (problem !== null) return problem;
    }
    return null;
  };
}

/** True for `undefined`, `null`, `false`, `""`, an empty list, or an object without fields. */
export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return isJsonObject(value) && Object.keys(value).length === 0;
}

function unreviewedFieldReason(field: string, rules: FieldRules, label: string): string {
  const reviewed = Object.keys(rules).find((name) => name.toLowerCase() === field.toLowerCase());
  return reviewed === undefined
    ? `unreviewed field "${field}" in ${label} is not allowed`
    : `${label} field "${field}" has the wrong case; the Docker API field is "${reviewed}"`;
}
