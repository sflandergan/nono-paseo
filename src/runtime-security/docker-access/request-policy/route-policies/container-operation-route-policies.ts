import type { AgentDockerObjectsSnapshot } from "../../agent-docker-objects.ts";
import { parseContainerId } from "../../docker-object-id.ts";
import type { ContainerReference } from "../../docker-object-reference.ts";
import { isJsonObject } from "../../strict-json.ts";
import { denyUnlessAgentContainer } from "../agent-docker-object-checks.ts";
import { unrestricted } from "../docker-field-policy-combinators.ts";
import type { DockerFieldPolicies } from "../docker-field-policy.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRequestBody,
  DockerRouteMatch,
  DockerRoutePolicy,
  ReviewedDockerRequest,
} from "../docker-route-policy.ts";
import { resourceLimitFields } from "../resource-limit-fields.ts";
import type { ResolvedDockerObjects } from "../resolved-docker-objects.ts";

/**
 * Route policies for operations on one container and for the container list.
 */

/** The resource limits and restart policy a container update may change. */
const containerUpdateFields: DockerFieldPolicies = {
  ...resourceLimitFields,
  RestartPolicy: unrestricted,
};

/** The fields of another container's listing row that the agent may see. */
const VISIBLE_FIELDS_OF_OTHER_CONTAINERS = [
  "Id",
  "Names",
  "Image",
  "State",
  "Status",
  "Ports",
] as const;

export const containerOperationRoutePolicies: readonly DockerRoutePolicy[] = [
  containerOperationPolicy("container-inspect", ["GET"], "/json", ["size"]),
  containerOperationPolicy("container-logs", ["GET"], "/logs", [
    "follow",
    "stdout",
    "stderr",
    "since",
    "until",
    "timestamps",
    "tail",
  ]),
  containerOperationPolicy("container-top", ["GET"], "/top", ["ps_args"]),
  containerOperationPolicy("container-stats", ["GET"], "/stats", ["stream", "one-shot"]),
  containerOperationPolicy("container-changes", ["GET"], "/changes", []),
  containerOperationPolicy("container-archive-read", ["GET", "HEAD"], "/archive", ["path"]),
  containerOperationPolicy(
    "container-archive-upload",
    ["PUT"],
    "/archive",
    ["path", "noOverwriteDirCheck", "copyUIDGID"],
    { kind: "stream" },
  ),
  containerOperationPolicy("container-start", ["POST"], "/start", ["detachKeys"]),
  containerOperationPolicy("container-stop", ["POST"], "/stop", ["signal", "t"]),
  containerOperationPolicy("container-restart", ["POST"], "/restart", ["signal", "t"]),
  containerOperationPolicy("container-kill", ["POST"], "/kill", ["signal"]),
  containerOperationPolicy("container-pause", ["POST"], "/pause", []),
  containerOperationPolicy("container-unpause", ["POST"], "/unpause", []),
  containerOperationPolicy("container-wait", ["POST"], "/wait", ["condition"]),
  {
    ...containerOperationPolicy("container-attach", ["POST"], "/attach", [
      "detachKeys",
      "logs",
      "stream",
      "stdin",
      "stdout",
      "stderr",
    ]),
    upgrade: true,
  },
  containerOperationPolicy("container-resize", ["POST"], "/resize", ["h", "w"]),
  containerOperationPolicy("container-rename", ["POST"], "/rename", ["name"]),
  {
    ...containerOperationPolicy("container-remove", ["DELETE"], "", ["v", "force", "link"]),
    daemonResponse: { changes: containerRemoveChanges },
  },
  {
    ...containerOperationPolicy("container-update", ["POST"], "/update", [], {
      kind: "json",
      fields: containerUpdateFields,
    }),
    decide: decideContainerUpdate,
  },
  {
    route: { name: "container-list", methods: ["GET"], path: "/containers/json" },
    queryParameters: {
      all: unrestricted,
      limit: unrestricted,
      size: unrestricted,
      filters: unrestricted,
    },
    requestBody: { kind: "none" },
    daemonResponse: { body: filterContainerList },
  },
];

/** Builds an operation on one container whose path names the container it acts on. */
function containerOperationPolicy(
  name: string,
  methods: readonly string[],
  pathSuffix: string,
  queryParameterNames: readonly string[],
  requestBody: DockerRequestBody = { kind: "none" },
): DockerRoutePolicy {
  return {
    route: { name, methods, path: `/containers/{container}${pathSuffix}` },
    queryParameters: Object.fromEntries(
      queryParameterNames.map((parameter) => [parameter, unrestricted]),
    ),
    requestBody,
    decide: decideContainerOperation,
  };
}

/** Allows an operation on the agent's own container only. */
function decideContainerOperation(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessAgentContainer(containerReferenceInPath(request), agent, dockerObjects);
  return denial ?? allow(request.forward);
}

/** Allows a resource-limit update of the agent's own container; the JSON body is required. */
function decideContainerUpdate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessAgentContainer(containerReferenceInPath(request), agent, dockerObjects);
  if (denial !== null) return denial;
  return request.body === null
    ? deny("a container update needs a JSON body", "malformed")
    : allow(request.forward);
}

/** Records the removed container by the ID the daemon resolved for the path container. */
function containerRemoveChanges(
  _daemonBody: unknown,
  context: DaemonResponseContext,
): readonly AgentDockerObjectChange[] {
  const id = context.dockerObjects.containerId(containerReferenceInPath(context.request));
  return id === null ? [] : [{ change: "removed", object: { kind: "container", id } }];
}

/** `GET /containers/json`: the agent's rows whole, every other row reduced to its visible fields. */
function filterContainerList(daemonBody: unknown, agent: AgentDockerObjectsSnapshot): unknown {
  if (!Array.isArray(daemonBody)) return daemonBody;
  return daemonBody.map((row) =>
    isJsonObject(row) && isAgentContainer(row["Id"], agent) ? row : visibleFieldsOf(row),
  );
}

/**
 * The container reference in the request path. Throws when a container route matched a path that
 * names no container, which the route policy's path template rules out.
 */
function containerReferenceInPath(request: {
  readonly routeMatch: DockerRouteMatch;
}): ContainerReference {
  const object = request.routeMatch.target;
  if (object?.kind !== "container") {
    throw new Error("A container route's path must name a container.");
  }
  return object.reference;
}

function isAgentContainer(value: unknown, agent: AgentDockerObjectsSnapshot): boolean {
  const id = parseContainerId(value);
  return id !== null && agent.containers.has(id);
}

function visibleFieldsOf(row: unknown): Record<string, unknown> {
  if (!isJsonObject(row)) return {};
  return Object.fromEntries(
    VISIBLE_FIELDS_OF_OTHER_CONTAINERS.filter((field) => Object.hasOwn(row, field)).map((field) => [
      field,
      row[field],
    ]),
  );
}
