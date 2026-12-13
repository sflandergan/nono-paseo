import { isJsonObject, parseStrictJson } from "./strict-json.ts";
import { ENDPOINT_FIELDS, OWNER_LABEL, RESOURCE_LIMIT_FIELDS, pathContainerProblem } from "./create-rules.ts";
import {
  allow,
  badRequest,
  deny,
  notFound,
  unreviewedParameter,
  type DockerDecision,
  type PreparedDockerRequest,
  type RouteRule,
  type RuleContext,
} from "./decisions.ts";
import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
import { anyValue, checkFields, objectWith, stringValue, type FieldRules } from "./field-rules.ts";
import { useFullIdsInNetworkConnect } from "./references.ts";
import { parseVolumeName } from "./volume-name.ts";

/** Predefined networks any agent may inspect and connect its containers to. */
const SHARED_PREDEFINED_NETWORKS = ["bridge", "none"];

const CONTAINER_UPDATE_FIELDS: FieldRules = { ...RESOURCE_LIMIT_FIELDS, RestartPolicy: anyValue };
const EXEC_START_FIELDS: FieldRules = { Detach: anyValue, Tty: anyValue, ConsoleSize: anyValue };
const NETWORK_CONNECT_FIELDS: FieldRules = { Container: stringValue, EndpointConfig: objectWith(ENDPOINT_FIELDS) };
const NETWORK_DISCONNECT_FIELDS: FieldRules = { Container: stringValue, Force: anyValue };

/** Reads, lifecycle actions, attach, archive upload, and remove on the agent's container. */
export const decideContainerOperation: RouteRule = (request, context) => {
  const problem = pathContainerProblem(request, context);
  return problem === null ? allow(request, context) : deny(problem);
};

export const decideContainerUpdate: RouteRule = (request, context) => {
  const problem = pathContainerProblem(request, context);
  return problem === null ? strictJsonBody(request, context, CONTAINER_UPDATE_FIELDS, "container update") : deny(problem);
};

export const decideExecStart: RouteRule = (request, context) => {
  const problem = execProblem(request, context);
  return problem ?? strictJsonBody(request, context, EXEC_START_FIELDS, "exec start");
};

export const decideExecOperation: RouteRule = (request, context) => {
  return execProblem(request, context) ?? allow(request, context);
};

export const decideNetworkInspect: RouteRule = (request, context) => {
  const problem = networkProblem(request, context, SHARED_PREDEFINED_NETWORKS);
  return problem === null ? allow(request, context) : deny(problem);
};

export const decideNetworkRemove: RouteRule = (request, context) => {
  const problem = networkProblem(request, context, []);
  return problem === null ? allow(request, context) : deny(problem);
};

export const decideNetworkConnect = networkMembershipChange(NETWORK_CONNECT_FIELDS, "network connect");
export const decideNetworkDisconnect = networkMembershipChange(NETWORK_DISCONNECT_FIELDS, "network disconnect");

/** Inspect and remove of the agent's volume, by exact name. */
export const decideVolumeOperation: RouteRule = (request, context) => {
  const reference = request.route.reference?.value ?? "";
  const name = parseVolumeName(reference);
  return name !== null && context.resources.hasVolume(name)
    ? allow(request, context)
    : deny(`volume "${reference}" does not belong to this agent`);
};

/** The event stream, limited to resources carrying the agent's owner label. */
export const decideEvents: RouteRule = (request, context) => {
  const problem = unreviewedParameter(request.query, ["since", "until", "filters"]);
  if (problem !== null) return deny(problem);
  const filters = filtersWithOwnerLabel(request.query.get("filters"), context.resources.agentId);
  if (typeof filters === "string") return badRequest(filters);
  const query = new URLSearchParams(request.query);
  query.set("filters", JSON.stringify(filters));
  return allow(request, context, { query });
};

function strictJsonBody(
  request: PreparedDockerRequest,
  context: RuleContext,
  fields: FieldRules,
  label: string,
): DockerDecision {
  if (request.body === null) return badRequest(`a ${label} needs a JSON body`);
  const problem = checkFields(request.body, fields, label, context.resources);
  return problem === null ? allow(request, context, { body: request.body }) : deny(problem);
}

/**
 * A refusal unless the daemon reports that the exec instance runs in one of the agent's containers,
 * or `null` when it does.
 */
function execProblem(request: PreparedDockerRequest, context: RuleContext): DockerDecision | null {
  const reference = request.route.reference;
  if (reference === null || reference.type !== "exec") return badRequest("an exec request needs an exec instance ID");
  const containerId = context.resolved.containerOfExec(reference.value);
  if (containerId === null) return notFound(`no such exec instance: ${reference.value}`);
  return context.resources.hasContainer(containerId)
    ? null
    : deny(`exec instance ${reference.value} runs in a container that does not belong to this agent`);
}

/** Refusal reason unless the path network is the agent's or one of `sharedNames`, or `null`. */
function networkProblem(request: PreparedDockerRequest, context: RuleContext, sharedNames: readonly string[]): string | null {
  const reference = request.route.reference?.value ?? "";
  const network = context.resolved.network(reference);
  const id = parseNetworkId(network?.id);
  if (id !== null && (context.resources.hasNetwork(id) || sharedNames.includes(network?.name ?? ""))) return null;
  return `network "${reference}" does not belong to this agent`;
}

/** Connect or disconnect: the network is the agent's or shared, and the container is the agent's. */
function networkMembershipChange(fields: FieldRules, label: string): RouteRule {
  return (request, context) => {
    const problem = networkProblem(request, context, SHARED_PREDEFINED_NETWORKS);
    if (problem !== null) return deny(problem);
    if (request.body === null) return badRequest(`a ${label} needs a JSON body`);
    const body = structuredClone(request.body);
    useFullIdsInNetworkConnect(body, context.resolved);
    const fieldProblem = checkFields(body, fields, label, context.resources);
    if (fieldProblem !== null) return deny(fieldProblem);
    const container = typeof body["Container"] === "string" ? body["Container"] : "";
    const id = parseContainerId(container);
    if (id === null || !context.resources.hasContainer(id)) {
      return deny(`container "${container}" does not belong to this agent`);
    }
    return allow(request, context, { body });
  };
}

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
