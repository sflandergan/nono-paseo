import type { AllowedFieldCheck } from "./allowed-fields.ts";
import { isJsonObject } from "./strict-json.ts";

/** The label that marks a container, network, or volume with the agent that created it. */
export const OWNER_LABEL = "nono-paseo.agent";

/** Labels beginning with this prefix are reserved so the owner label cannot be spoofed. */
const RESERVED_LABEL_PREFIX = "nono-paseo.";

/** Client labels; the `nono-paseo.` namespace is reserved so the owner label cannot be spoofed. */
export const clientLabels: AllowedFieldCheck = (value, field) => {
  if (value === undefined || value === null) return null;
  if (!isJsonObject(value)) return `${field} must be an object`;
  const reserved = Object.keys(value).find((key) => key.startsWith(RESERVED_LABEL_PREFIX));
  if (reserved !== undefined) return `label "${reserved}" is reserved for nono-paseo`;
  return Object.values(value).every((entry) => typeof entry === "string") ? null : "label values must be strings";
};

/**
 * Adds the owning agent's label to a create body and returns the same body. The policy applies it
 * to its own clone after field review, so a client can never supply the owner label itself.
 */
export function withOwnerLabel(body: Record<string, unknown>, agentId: string): Record<string, unknown> {
  const labels = isJsonObject(body["Labels"]) ? body["Labels"] : {};
  body["Labels"] = { ...labels, [OWNER_LABEL]: agentId };
  return body;
}
