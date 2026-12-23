import { isJsonObject } from "../../../json-object.ts";
import type { AgentDockerObjectsSnapshot } from "../../agent-docker-objects.ts";
import {
  GENERATED_VOLUME_NAME_PREFIX,
  isGeneratedVolumeName,
  parseVolumeName,
} from "../../volume-name.ts";
import { denyUnlessAgentVolume } from "../agent-docker-object-checks.ts";
import { mustBeEmpty, oneOf, unrestricted } from "../docker-field-policy-expressions.ts";
import type { DockerFieldPolicies, DockerFieldPolicy } from "../docker-field-policy.ts";
import { noDockerObjectReferences } from "../docker-object-references.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRouteMatch,
  DockerRoutePolicy,
  ReviewedDockerRequest,
} from "../docker-route-policy.ts";
import { clientLabels, withOwnerLabel } from "../owner-label.ts";
import type { ResolvedDockerObjects } from "../resolved-docker-objects.ts";

/**
 * Route policies for volume endpoints.
 */

const unusedVolumeName: DockerFieldPolicy = {
  references: (value) => {
    const name = parseVolumeName(value);
    return name === null
      ? noDockerObjectReferences
      : { ...noDockerObjectReferences, volumeNames: [name] };
  },
  review: (value, field, agent, dockerObjects) => {
    if (typeof value !== "string") return deny(`${field} must be a string`, "forbidden");
    const name = parseVolumeName(value);
    if (name === null) return deny(`volume name "${value}" is not valid`, "malformed");
    if (isGeneratedVolumeName(name)) {
      return deny(
        `volume name "${name}" uses the reserved prefix "${GENERATED_VOLUME_NAME_PREFIX}"`,
        "forbidden",
      );
    }
    return dockerObjects.volumeExists(name) && !agent.volumes.has(name)
      ? deny(`volume "${name}" already exists`, "forbidden")
      : null;
  },
};

const volumeCreateFields: DockerFieldPolicies = {
  Name: unusedVolumeName,
  Driver: oneOf(["", "local"]),
  DriverOpts: mustBeEmpty,
  Labels: clientLabels,
  ClusterVolumeSpec: mustBeEmpty,
};

export const volumeRoutePolicies: readonly DockerRoutePolicy[] = [
  {
    route: { name: "volume-list", methods: ["GET"], path: "/volumes" },
    queryParameters: { filters: unrestricted },
    requestBody: { kind: "none" },
    daemonResponse: { body: filterVolumeList },
  },
  {
    route: { name: "volume-create", methods: ["POST"], path: "/volumes/create" },
    queryParameters: {},
    requestBody: { kind: "json", fields: volumeCreateFields },
    decide: decideVolumeCreate,
    daemonResponse: { changes: volumeCreateChanges },
  },
  {
    route: { name: "volume-inspect", methods: ["GET"], path: "/volumes/{volume}" },
    queryParameters: {},
    requestBody: { kind: "none" },
    decide: decideVolumeOperation,
  },
  {
    route: { name: "volume-remove", methods: ["DELETE"], path: "/volumes/{volume}" },
    queryParameters: { force: unrestricted },
    requestBody: { kind: "none" },
    decide: decideVolumeOperation,
    daemonResponse: { changes: volumeRemoveChanges },
  },
];

/** Allows a volume create and forwards the reviewed body with the owning agent's label. */
function decideVolumeCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
): DockerPolicyDecision {
  const body = withOwnerLabel(request.body ?? {}, agent.agentId);
  return allow({ ...request.forward, body: JSON.stringify(body) });
}

/**
 * Allows inspect and remove of the agent's volume only, by exact name. A name no volume has is
 * answered not-found, so Compose creates the named volume after its inspect; a volume another
 * agent owns stays forbidden.
 */
function decideVolumeOperation(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerPolicyDecision {
  const name = parseVolumeName(volumeNameInPath(request));
  if (name !== null && !agent.volumes.has(name) && !dockerObjects.volumeExists(name)) {
    return deny(`no such volume: ${name}`, "not-found");
  }
  const denial = denyUnlessAgentVolume(volumeNameInPath(request), agent);
  return denial ?? allow(request.forward);
}

/** `GET /volumes`: only the agent's volumes. */
function filterVolumeList(daemonBody: unknown, agent: AgentDockerObjectsSnapshot): unknown {
  if (!isJsonObject(daemonBody) || !Array.isArray(daemonBody["Volumes"])) return daemonBody;
  const volumes = daemonBody["Volumes"].filter(
    (row) => isJsonObject(row) && isAgentVolume(row["Name"], agent),
  );
  return { ...daemonBody, Volumes: volumes };
}

/** Records a volume the daemon created; a reply Name that does not parse changes nothing. */
function volumeCreateChanges(daemonBody: unknown): readonly AgentDockerObjectChange[] {
  const name = isJsonObject(daemonBody) ? parseVolumeName(daemonBody["Name"]) : null;
  return name === null ? [] : [{ change: "created", object: { kind: "volume", name } }];
}

/** Forgets the volume the daemon removed, named in the request path. */
function volumeRemoveChanges(
  _daemonBody: unknown,
  context: DaemonResponseContext,
): readonly AgentDockerObjectChange[] {
  const name = parseVolumeName(volumeNameInPath(context.request));
  return name === null ? [] : [{ change: "removed", object: { kind: "volume", name } }];
}

/** The volume name in the request path, or `""` when the path names no volume. */
function volumeNameInPath(request: { readonly routeMatch: DockerRouteMatch }): string {
  const object = request.routeMatch.target;
  return object?.kind === "volume" ? object.name : "";
}

function isAgentVolume(value: unknown, agent: AgentDockerObjectsSnapshot): boolean {
  const name = parseVolumeName(value);
  return name !== null && agent.volumes.has(name);
}
