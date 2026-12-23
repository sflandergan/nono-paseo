import type { AgentId } from "../../../agent-id.ts";
import { isJsonObject } from "../../../json-object.ts";
import type { AgentDockerObjectsSnapshot } from "../../agent-docker-objects.ts";
import { olderDockerApiVersion, REVIEWED_DOCKER_API_VERSION } from "../../docker-api-version.ts";
import { parseStrictJson } from "../../strict-json.ts";
import { unrestricted } from "../docker-field-policy-expressions.ts";
import type { DockerFieldPolicy } from "../docker-field-policy.ts";
import {
  allow,
  deny,
  isDeny,
  type Deny,
  type DockerPolicyDecision,
} from "../docker-policy-decision.ts";
import type { DockerRoutePolicy, ReviewedDockerRequest } from "../docker-route-policy.ts";
import { OWNER_LABEL } from "../owner-label.ts";

/**
 * Route policies for the daemon's own endpoints and its event stream.
 */

const eventFilters: DockerFieldPolicy = {
  review: (value) => {
    const client = readEventFilters(value);
    return isDeny(client) ? client : null;
  },
};

export const daemonRoutePolicies: readonly DockerRoutePolicy[] = [
  {
    route: { name: "ping", methods: ["GET", "HEAD"], path: "/_ping" },
    queryParameters: {},
    requestBody: { kind: "none" },
    daemonResponse: {
      headers: (headers, context) => ({
        ...headers,
        "api-version": olderDockerApiVersion(context.daemonApiVersion, REVIEWED_DOCKER_API_VERSION),
        "builder-version": "1",
      }),
    },
  },
  {
    route: { name: "version", methods: ["GET"], path: "/version" },
    queryParameters: {},
    requestBody: { kind: "none" },
    daemonResponse: {
      body: (daemonBody, _agent, context) =>
        isJsonObject(daemonBody)
          ? {
              ...daemonBody,
              ApiVersion: olderDockerApiVersion(
                context.daemonApiVersion,
                REVIEWED_DOCKER_API_VERSION,
              ),
            }
          : daemonBody,
    },
  },
  {
    route: { name: "info", methods: ["GET"], path: "/info" },
    queryParameters: {},
    requestBody: { kind: "none" },
  },
  {
    route: { name: "events", methods: ["GET"], path: "/events" },
    queryParameters: { since: unrestricted, until: unrestricted, filters: eventFilters },
    requestBody: { kind: "none" },
    decide: decideEvents,
  },
];

function decideEvents(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
): DockerPolicyDecision {
  const client = readEventFilters(request.query.get("filters"));
  if (isDeny(client)) return client;
  const query = new URLSearchParams(request.query);
  query.set("filters", JSON.stringify(eventFiltersLimitedToAgent(client.filters, agent.agentId)));
  return allow({ ...request.forward, query });
}

/**
 * Returns Docker's event filter map with the client's filters plus a label filter for the owning
 * agent. Docker's `filters` query parameter is the event filter map, not query conditions.
 */
function eventFiltersLimitedToAgent(
  filters: Readonly<Record<string, unknown>>,
  agentId: AgentId,
): Record<string, unknown> {
  const merged = Object.create(null) as Record<string, unknown>;
  for (const [name, value] of Object.entries(filters)) merged[name] = value;
  const labels = Object.create(null) as Record<string, unknown>;
  for (const [label, value] of Object.entries(labelMap(filters["label"]) ?? {})) {
    labels[label] = value;
  }
  labels[`${OWNER_LABEL}=${agentId}`] = true;
  merged["label"] = labels;
  return merged;
}

/** Reads the client's event filters as an event filter map, or the denial of a malformed value. */
function readEventFilters(value: unknown): { readonly filters: Record<string, unknown> } | Deny {
  if (value === undefined || value === null || value === "") return { filters: {} };
  if (typeof value !== "string") return deny("events filters must be a JSON object", "malformed");
  let parsed: unknown;
  try {
    parsed = parseStrictJson(value);
  } catch {
    return deny("events filters must be a JSON object", "malformed");
  }
  if (!isJsonObject(parsed)) return deny("events filters must be a JSON object", "malformed");
  return labelMap(parsed["label"]) === null
    ? deny("events label filter must be a list or a map of labels", "malformed")
    : { filters: parsed };
}

/** Docker accepts a label filter as a list of labels or as a map from label to a value. */
function labelMap(value: unknown): Record<string, boolean> | null {
  if (value === undefined) return {};
  const labels = Array.isArray(value) ? value : isJsonObject(value) ? Object.keys(value) : null;
  if (labels === null || !labels.every((label) => typeof label === "string")) return null;
  return Object.fromEntries(labels.map((label) => [label, true]));
}
