import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import {
  checkAllowedFields,
  mustBeEmpty,
  oneOf,
  stringValue,
  unreviewedParameter,
  type AllowedFieldTable,
} from "../allowed-fields.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import type { AgentDockerObjectsView, DockerRequestReading, RouteRule } from "../docker-request-policy.ts";
import { isJsonObject } from "../strict-json.ts";
import { parseVolumeName, type VolumeName } from "../volume-name.ts";
import { clientLabels, withOwnerLabel } from "../owner-label.ts";
import type { ResolvedDockerObjects } from "../docker-object-resolution.ts";

const VOLUME_CREATE_FIELDS: AllowedFieldTable = {
  Name: stringValue,
  Driver: oneOf(["", "local"]),
  DriverOpts: mustBeEmpty,
  Labels: clientLabels,
  ClusterVolumeSpec: mustBeEmpty,
};

/** The generated anonymous volume names a container create body still needs. */
export interface AnonymousVolumeNames {
  /** How many names the proxy reserves before it calls `complete`. */
  readonly slots: number;
  /** Applies the names in order and returns the completed body as the proxy's serialisation. */
  complete(names: readonly VolumeName[]): string;
}

/**
 * Finds the anonymous volumes in a container create body — bare container paths in `Binds`, every
 * `Volumes` entry, and volume mounts without a source — and prepares them for generated agent
 * volumes. It reserves nothing: the Docker daemon proxy reserves the names and completes the body.
 */
export function anonymousVolumeNames(body: Record<string, unknown>): AnonymousVolumeNames {
  const hostConfig = isJsonObject(body["HostConfig"]) ? body["HostConfig"] : {};
  body["HostConfig"] = hostConfig;
  const binds = Array.isArray(hostConfig["Binds"]) ? hostConfig["Binds"] : [];
  const declared = isJsonObject(body["Volumes"]) ? Object.keys(body["Volumes"]) : [];
  const slots = binds.filter(isAnonymousBind).length + declared.length + anonymousMounts(hostConfig).length;
  return {
    slots,
    complete: (names) => {
      if (names.length !== slots) {
        throw new Error(`The container create needs ${slots} anonymous volume names, but ${names.length} were reserved.`);
      }
      let next = 0;
      const assigned = [
        ...binds.map((entry) => (isAnonymousBind(entry) ? `${names[next++]}:${String(entry)}` : entry)),
        ...declared.map((target) => `${names[next++]}:${target}`),
      ];
      if (assigned.length > 0) hostConfig["Binds"] = assigned;
      delete body["Volumes"];
      for (const mount of anonymousMounts(hostConfig)) mount["Source"] = names[next++];
      return JSON.stringify(body);
    },
  };
}

/** Allows a volume create after field review and adds the owning agent's label. */
export const decideVolumeCreate: RouteRule = (reading, objects, resolved) =>
  labelledCreate(reading, objects, resolved);

/** Inspect and remove of the agent's volume, by exact name. */
export const decideVolumeOperation: RouteRule = (reading, objects, resolved) => {
  const reference = reading.route.reference?.type === "volume" ? reading.route.reference.value : "";
  const name = parseVolumeName(reference);
  return name !== null && objects.hasVolume(name)
    ? allow(reading, resolved)
    : deny(`volume "${reference}" does not belong to this agent`, "forbidden");
};

/** `GET /volumes`: only the agent's volumes. */
export function filterVolumeList(body: unknown, objects: AgentDockerObjectsView): unknown {
  if (!isJsonObject(body) || !Array.isArray(body["Volumes"])) return body;
  const volumes = body["Volumes"].filter((row) => isJsonObject(row) && isAgentVolume(row["Name"], objects));
  return { ...body, Volumes: volumes };
}

/** Records a volume the daemon created. */
export async function afterVolumeCreate(objects: AgentDockerObjects, daemonBody: unknown): Promise<void> {
  const name = parseVolumeName(stringField(daemonBody, "Name"));
  if (name !== null) await objects.add({ kind: "volume", name });
}

/** Forgets a volume the daemon removed. */
export async function afterVolumeRemove(objects: AgentDockerObjects, name: VolumeName | null): Promise<void> {
  if (name !== null) await objects.remove({ kind: "volume", name });
}

function labelledCreate(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
): DockerPolicyDecision {
  if (reading.body === null) return deny("a volume create needs a JSON body", "malformed");
  const denial =
    unreviewedParameter(reading.query, []) ??
    checkAllowedFields(reading.body, VOLUME_CREATE_FIELDS, "volume create", objects);
  if (denial !== null) return deny(denial, "forbidden");
  return allow(reading, resolved, { body: withOwnerLabel(structuredClone(reading.body), objects.agentId) });
}

function isAgentVolume(value: unknown, objects: AgentDockerObjectsView): boolean {
  const name = parseVolumeName(value);
  return name !== null && objects.hasVolume(name);
}

function isAnonymousBind(entry: unknown): boolean {
  return typeof entry === "string" && !entry.includes(":");
}

function anonymousMounts(hostConfig: Record<string, unknown>): Array<Record<string, unknown>> {
  const mounts = Array.isArray(hostConfig["Mounts"]) ? hostConfig["Mounts"] : [];
  return mounts.filter(
    (mount): mount is Record<string, unknown> =>
      isJsonObject(mount) && mount["Type"] === "volume" && !mount["Source"],
  );
}

function stringField(body: unknown, field: string): string | null {
  return isJsonObject(body) && typeof body[field] === "string" ? body[field] : null;
}
