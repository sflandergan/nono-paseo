import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import { parseContainerId } from "../../../docker-object-id.ts";
import { isJsonObject } from "../../../strict-json.ts";
import { unrestricted } from "../../docker-field-policy-combinators.ts";
import { deny, type DockerPolicyDecision } from "../../docker-policy-decision.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRoutePolicy,
  ReviewedDockerRequest,
} from "../../docker-route-policy.ts";
import { withOwnerLabel } from "../../owner-label.ts";
import { allowWithAnonymousVolumes } from "./anonymous-volumes.ts";
import { containerConfigFields } from "./container-config-fields.ts";

/** The container create Docker route policy and what the daemon's reply records. */

export const containerCreatePolicy: DockerRoutePolicy = {
  route: { name: "container-create", methods: ["POST"], path: "/containers/create" },
  queryParameters: { name: unrestricted, platform: unrestricted },
  requestBody: { kind: "json", fields: containerConfigFields },
  decide: decideContainerCreate,
  daemonResponse: { changes: containerCreateChanges },
};

/** Allows a create whose body carries the owner label, and reserves a name per anonymous volume. */
function decideContainerCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
): DockerPolicyDecision {
  return request.body === null
    ? deny("a container create needs a JSON body", "malformed")
    : allowWithAnonymousVolumes(request, withOwnerLabel(request.body, agent.agentId));
}

/** Records the created container and every anonymous volume name the proxy reserved. */
function containerCreateChanges(
  daemonBody: unknown,
  context: DaemonResponseContext,
): readonly AgentDockerObjectChange[] {
  const changes: AgentDockerObjectChange[] = [];
  const id = isJsonObject(daemonBody) ? parseContainerId(daemonBody["Id"]) : null;
  if (id !== null) changes.push({ change: "created", object: { kind: "container", id } });
  for (const name of context.reservedVolumeNames) {
    changes.push({ change: "created", object: { kind: "volume", name } });
  }
  return changes;
}
