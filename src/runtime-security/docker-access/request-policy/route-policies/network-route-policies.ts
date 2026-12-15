import type { AgentDockerObjectsSnapshot } from "../../agent-docker-objects.ts";
import { parseContainerId, parseNetworkId } from "../../docker-object-id.ts";
import type { NetworkReference } from "../../docker-object-reference.ts";
import { isJsonObject } from "../../strict-json.ts";
import {
  denyUnlessAgentNetwork,
  denyUnlessAgentOrSharedNetwork,
} from "../agent-docker-object-checks.ts";
import {
  listOf,
  mustBeEmpty,
  nestedFields,
  oneOf,
  text,
  unrestricted,
} from "../docker-field-policy-combinators.ts";
import type { DockerFieldPolicies } from "../docker-field-policy.ts";
import {
  isDefaultDockerBridgeNetwork,
  isHostNetwork,
  isNoNetworking,
} from "../docker-network-modes.ts";
import { agentContainerReference } from "../docker-object-field-policies.ts";
import { allow, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRouteMatch,
  DockerRoutePolicy,
  ReviewedDockerRequest,
} from "../docker-route-policy.ts";
import { networkEndpointFields } from "../network-endpoint-fields.ts";
import { clientLabels, withOwnerLabel } from "../owner-label.ts";
import type { ResolvedDockerObjects } from "../resolved-docker-objects.ts";

/**
 * Route policies for network endpoints.
 */

const networkCreateFields: DockerFieldPolicies = {
  Name: text,
  Driver: oneOf(["", "bridge"]),
  Scope: oneOf(["", "local"]),
  EnableIPv4: unrestricted,
  EnableIPv6: unrestricted,
  IPAM: nestedFields({
    Driver: oneOf(["", "default"]),
    Options: mustBeEmpty,
    Config: listOf(
      nestedFields({
        Subnet: text,
        IPRange: text,
        Gateway: text,
        AuxiliaryAddresses: unrestricted,
      }),
    ),
  }),
  Internal: unrestricted,
  Attachable: unrestricted,
  Ingress: mustBeEmpty,
  ConfigOnly: mustBeEmpty,
  ConfigFrom: mustBeEmpty,
  Options: nestedFields({ "com.docker.network.driver.mtu": text }),
  Labels: clientLabels,
};

const networkConnectFields: DockerFieldPolicies = {
  Container: agentContainerReference({ suffix: false }),
  EndpointConfig: nestedFields(networkEndpointFields),
};

const networkDisconnectFields: DockerFieldPolicies = {
  Container: agentContainerReference({ suffix: false }),
  Force: unrestricted,
};

export const networkRoutePolicies: readonly DockerRoutePolicy[] = [
  {
    route: { name: "network-list", methods: ["GET"], path: "/networks" },
    queryParameters: { filters: unrestricted },
    requestBody: { kind: "none" },
    daemonResponse: { body: filterNetworkList },
  },
  {
    route: { name: "network-create", methods: ["POST"], path: "/networks/create" },
    queryParameters: {},
    requestBody: { kind: "json", fields: networkCreateFields },
    decide: decideNetworkCreate,
    daemonResponse: { changes: networkCreateChanges },
  },
  {
    route: { name: "network-inspect", methods: ["GET"], path: "/networks/{network}" },
    queryParameters: { verbose: unrestricted, scope: unrestricted },
    requestBody: { kind: "none" },
    decide: decideNetworkInspect,
    daemonResponse: { body: filterNetworkInspect },
  },
  {
    route: { name: "network-remove", methods: ["DELETE"], path: "/networks/{network}" },
    queryParameters: {},
    requestBody: { kind: "none" },
    decide: decideNetworkRemove,
    daemonResponse: { changes: networkRemoveChanges },
  },
  {
    route: { name: "network-connect", methods: ["POST"], path: "/networks/{network}/connect" },
    queryParameters: {},
    requestBody: { kind: "json", fields: networkConnectFields },
    decide: decideNetworkConnect,
  },
  {
    route: {
      name: "network-disconnect",
      methods: ["POST"],
      path: "/networks/{network}/disconnect",
    },
    queryParameters: {},
    requestBody: { kind: "json", fields: networkDisconnectFields },
    decide: decideNetworkDisconnect,
  },
];

/** Allows a network create and forwards the reviewed body with the owning agent's label. */
function decideNetworkCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
): DockerPolicyDecision {
  const body = withOwnerLabel(request.body ?? {}, agent.agentId);
  return allow({ ...request.forward, body: JSON.stringify(body) });
}

/** Allows inspect of the agent's network or a shared network. */
function decideNetworkInspect(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessAgentOrSharedNetwork(
    networkReferenceInPath(request),
    agent,
    dockerObjects,
  );
  return denial ?? allow(request.forward);
}

/** Allows remove of the agent's network only; the shared predefined networks cannot be removed. */
function decideNetworkRemove(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessAgentNetwork(networkReferenceInPath(request), agent, dockerObjects);
  return denial ?? allow(request.forward);
}

/** Allows a connect to the agent's network or a shared network. */
function decideNetworkConnect(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessAgentOrSharedNetwork(
    networkReferenceInPath(request),
    agent,
    dockerObjects,
  );
  return denial ?? allow(request.forward);
}

/** Allows a disconnect from the agent's network or a shared network. */
function decideNetworkDisconnect(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const denial = denyUnlessAgentOrSharedNetwork(
    networkReferenceInPath(request),
    agent,
    dockerObjects,
  );
  return denial ?? allow(request.forward);
}

/** `GET /networks`: the agent's networks and the predefined networks, without other agents' containers. */
function filterNetworkList(daemonBody: unknown, agent: AgentDockerObjectsSnapshot): unknown {
  if (!Array.isArray(daemonBody)) return daemonBody;
  return daemonBody
    .filter(
      (row) =>
        isJsonObject(row) &&
        (isAgentNetwork(row["Id"], agent) || isListedPredefinedNetwork(String(row["Name"]))),
    )
    .map((row) => filterNetworkInspect(row, agent));
}

/** `GET /networks/{network}`: the attached-container map reduced to the agent's containers. */
function filterNetworkInspect(daemonBody: unknown, agent: AgentDockerObjectsSnapshot): unknown {
  if (!isJsonObject(daemonBody) || !isJsonObject(daemonBody["Containers"])) return daemonBody;
  const containers = Object.entries(daemonBody["Containers"]).filter(([id]) =>
    isAgentContainer(id, agent),
  );
  return { ...daemonBody, Containers: Object.fromEntries(containers) };
}

/** Records a network the daemon created; a reply Id that does not parse changes nothing. */
function networkCreateChanges(daemonBody: unknown): readonly AgentDockerObjectChange[] {
  const id = isJsonObject(daemonBody) ? parseNetworkId(daemonBody["Id"]) : null;
  return id === null ? [] : [{ change: "created", object: { kind: "network", id } }];
}

/** Forgets the network the daemon removed, identified by the path network's resolved ID. */
function networkRemoveChanges(
  _daemonBody: unknown,
  context: DaemonResponseContext,
): readonly AgentDockerObjectChange[] {
  const network = context.dockerObjects.network(networkReferenceInPath(context.request));
  return network === null
    ? []
    : [{ change: "removed", object: { kind: "network", id: network.id } }];
}

/**
 * The network reference in the request path. Throws when a network route matched a path that names
 * no network, which the route policy's path template rules out.
 */
function networkReferenceInPath(request: {
  readonly routeMatch: DockerRouteMatch;
}): NetworkReference {
  const object = request.routeMatch.target;
  if (object?.kind !== "network") {
    throw new Error("A network route's path must name a network.");
  }
  return object.reference;
}

/** True for the daemon's predefined networks that every agent's listing includes. */
function isListedPredefinedNetwork(name: string): boolean {
  return isDefaultDockerBridgeNetwork(name) || isHostNetwork(name) || isNoNetworking(name);
}

function isAgentNetwork(value: unknown, agent: AgentDockerObjectsSnapshot): boolean {
  const id = parseNetworkId(value);
  return id !== null && agent.networks.has(id);
}

function isAgentContainer(value: unknown, agent: AgentDockerObjectsSnapshot): boolean {
  const id = parseContainerId(value);
  return id !== null && agent.containers.has(id);
}
