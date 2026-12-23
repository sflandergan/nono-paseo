import type { AgentId } from "../../agent-id.ts";
import { isJsonObject } from "../../json-object.ts";
import type { DockerFieldPolicy } from "./docker-field-policy.ts";
import { deny } from "./docker-policy-decision.ts";

/**
 * The owner label that marks a Docker object with the agent that created it, the client-label field
 * policy, and the owner-label rewrite that returns a new create body.
 */

/** The label that marks a container, network, or volume with the agent that created it. */
export const OWNER_LABEL = "nono-paseo.agent";

/** Client labels; the `nono-paseo.` namespace is reserved so the owner label cannot be spoofed. */
export const clientLabels: DockerFieldPolicy = {
  review: (value, field) => {
    if (value === undefined || value === null) return null;
    if (!isJsonObject(value)) return deny(`${field} must be an object`, "forbidden");
    const reserved = Object.keys(value).find((key) => key.startsWith(RESERVED_LABEL_PREFIX));
    if (reserved !== undefined) {
      return deny(`label "${reserved}" is reserved for nono-paseo`, "forbidden");
    }
    return Object.values(value).every((entry) => typeof entry === "string")
      ? null
      : deny("label values must be strings", "forbidden");
  },
};

/**
 * Returns a new create body whose `Labels` is the client's labels plus the owning agent's label;
 * the owner label wins and keeps the position a client-supplied one had. Never mutates `body`.
 */
export function withOwnerLabel(
  body: Readonly<Record<string, unknown>>,
  agentId: AgentId,
): Record<string, unknown> {
  const labels = isJsonObject(body["Labels"]) ? body["Labels"] : {};
  return { ...body, Labels: { ...labels, [OWNER_LABEL]: agentId } };
}

/** Labels beginning with this prefix are reserved so the owner label cannot be spoofed. */
const RESERVED_LABEL_PREFIX = "nono-paseo.";
