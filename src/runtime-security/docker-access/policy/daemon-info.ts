import { unreviewedParameter } from "../allowed-fields.ts";
import { allow, deny, forwardUnchanged } from "../docker-policy-decision.ts";
import type { RouteRule } from "../docker-request-policy.ts";
import { OWNER_LABEL } from "../owner-label.ts";
import { isJsonObject, parseStrictJson } from "../strict-json.ts";

/** Ping, version, and info describe the daemon itself and are forwarded as asked. */
export const decideDaemonInfo: RouteRule = forwardUnchanged;

/** The event stream, limited to resources carrying the agent's owner label. */
export const decideEvents: RouteRule = (reading, objects, resolved) => {
  const denial = unreviewedParameter(reading.query, ["since", "until", "filters"]);
  if (denial !== null) return deny(denial, "forbidden");
  const filters = filtersWithOwnerLabel(reading.query.get("filters"), objects.agentId);
  if (typeof filters === "string") return deny(filters, "malformed");
  const query = new URLSearchParams(reading.query);
  query.set("filters", JSON.stringify(filters));
  return allow(reading, resolved, { query });
};

/** The client's event filters plus the owner label, or a malformed-request reason. */
function filtersWithOwnerLabel(text: string | null, agentId: string): Record<string, unknown> | string {
  let filters: unknown = {};
  if (text !== null && text !== "") {
    try {
      filters = parseStrictJson(text);
    } catch {
      return "events filters must be a JSON object";
    }
  }
  if (!isJsonObject(filters)) return "events filters must be a JSON object";
  const labels = labelSet(filters["label"]);
  if (labels === null) return "events label filter must be a list or a map of labels";
  return { ...filters, label: { ...labels, [`${OWNER_LABEL}=${agentId}`]: true } };
}

/** Docker accepts label filters as a list or as a map from label to `true`. */
function labelSet(value: unknown): Record<string, boolean> | null {
  if (value === undefined) return {};
  const labels = Array.isArray(value) ? value : isJsonObject(value) ? Object.keys(value) : null;
  if (labels === null || !labels.every((label) => typeof label === "string")) return null;
  return Object.fromEntries(labels.map((label) => [label, true]));
}
