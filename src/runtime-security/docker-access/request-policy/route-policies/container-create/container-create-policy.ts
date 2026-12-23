import { isJsonObject } from "../../../../json-object.ts";
import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
  VOLUME_SUBPATH_API_VERSION,
  type DockerApiVersion,
} from "../../../docker-api-version.ts";
import { parseContainerId } from "../../../docker-object-id.ts";
import { unrestricted } from "../../docker-field-policy-expressions.ts";
import { forwardPath } from "../../docker-forward-path.ts";
import { deny, type DockerPolicyDecision } from "../../docker-policy-decision.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRoutePolicy,
  ReviewedDockerRequest,
} from "../../docker-route-policy.ts";
import { withOwnerLabel } from "../../owner-label.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";
import { allowWithAnonymousVolumes } from "./anonymous-volumes.ts";
import { containerConfigFields } from "./container-config-fields.ts";
import { withDockerWorkspaceMounts } from "./docker-workspace-mounts.ts";

/** The container create Docker route policy and what the daemon's reply records. */

export const containerCreatePolicy: DockerRoutePolicy = {
  route: { name: "container-create", methods: ["POST"], path: "/containers/create" },
  queryParameters: { name: unrestricted, platform: unrestricted },
  requestBody: { kind: "json", fields: containerConfigFields },
  decide: decideContainerCreate,
  daemonResponse: { changes: containerCreateChanges },
};

/**
 * Allows a create whose body carries the owner label: host bind mounts become Docker workspace
 * mounts, forwarded at an API version with volume subpaths, and each anonymous volume gets a name.
 */
function decideContainerCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
  daemonApiVersion: DockerApiVersion,
): DockerPolicyDecision {
  if (request.body === null) return deny("a container create needs a JSON body", "malformed");
  const rewrite = withDockerWorkspaceMounts(request.body, agent, dockerObjects);
  const body = withOwnerLabel(rewrite.body, agent.agentId);
  const [first] = rewrite.hostBinds;
  if (first === undefined) return allowWithAnonymousVolumes(request, body);
  if (compareDockerApiVersions(daemonApiVersion, VOLUME_SUBPATH_API_VERSION) < 0) {
    return deny(
      `host bind mount "${first.source}" is not allowed: Docker workspace mounts need Docker 26 or newer (API ${VOLUME_SUBPATH_API_VERSION}), and this daemon supports API ${daemonApiVersion}`,
      "forbidden",
    );
  }
  const allowed = allowWithAnonymousVolumes(
    atSubpathApiVersion(request, dockerObjects, daemonApiVersion),
    body,
  );
  return {
    ...allowed,
    dockerWorkspaceMounts: { directoriesToCreate: rewrite.directoriesToCreate },
  };
}

/** The request with its forward path raised to the oldest version that accepts a subpath. */
function atSubpathApiVersion(
  request: ReviewedDockerRequest,
  dockerObjects: ResolvedDockerObjects,
  daemonApiVersion: DockerApiVersion,
): ReviewedDockerRequest {
  const version =
    request.routeMatch.version ??
    olderDockerApiVersion(REVIEWED_DOCKER_API_VERSION, daemonApiVersion);
  if (compareDockerApiVersions(version, VOLUME_SUBPATH_API_VERSION) >= 0) return request;
  const path = forwardPath(request.routeMatch, VOLUME_SUBPATH_API_VERSION, dockerObjects);
  return { ...request, forward: { ...request.forward, path } };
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
