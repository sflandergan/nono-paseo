import { isJsonObject } from "../../../strict-json.ts";
import type { VolumeName } from "../../../volume-name.ts";
import { allow, type Allow, type BodyNeedingVolumeNames } from "../../docker-policy-decision.ts";
import type { ReviewedDockerRequest } from "../../docker-route-policy.ts";

/**
 * Counting the anonymous volumes of a reviewed container create body and completing the forwarded
 * body once the proxy has reserved a generated agent volume name for each.
 */

/**
 * Allows a container create whose owner label is already applied. A body without anonymous volumes
 * forwards as its text; otherwise the proxy reserves `volumeCount` names and calls `withNames`,
 * which builds a new body and never changes the reviewed body.
 */
export function allowWithAnonymousVolumes(
  request: ReviewedDockerRequest,
  body: Readonly<Record<string, unknown>>,
): Allow {
  const count = anonymousVolumeCount(body);
  if (count === 0) return allow({ ...request.forward, body: JSON.stringify(body) });
  const needingNames: BodyNeedingVolumeNames = {
    volumeCount: count,
    withNames: (names) => {
      if (names.length !== count) {
        throw new Error(
          `The container create needs ${count} anonymous volume names, but ${names.length} were reserved.`,
        );
      }
      return JSON.stringify(completedBody(body, names));
    },
  };
  return allow({ ...request.forward, body: needingNames });
}

/** A new create body with generated names in the anonymous Binds, Volumes, and Mounts positions. */
function completedBody(
  body: Readonly<Record<string, unknown>>,
  names: readonly VolumeName[],
): Record<string, unknown> {
  const hostConfig = hostConfigOf(body);
  const binds = arrayField(hostConfig, "Binds");
  const targets = volumeTargets(body);
  let next = 0;
  const assignedBinds = [
    ...binds.map((entry) => (isAnonymousBind(entry) ? `${names[next++]}:${String(entry)}` : entry)),
    ...targets.map((target) => `${names[next++]}:${target}`),
  ];
  const mounts = arrayField(hostConfig, "Mounts").map((mount) =>
    isAnonymousVolumeMount(mount) ? { ...mount, Source: names[next++] } : mount,
  );
  const { Volumes: _volumes, ...withoutVolumes } = body;
  return {
    ...withoutVolumes,
    HostConfig: {
      ...hostConfig,
      ...(assignedBinds.length > 0 ? { Binds: assignedBinds } : {}),
      ...(Object.hasOwn(hostConfig, "Mounts") ? { Mounts: mounts } : {}),
    },
  };
}

/** How many anonymous volumes the reviewed body declares. */
function anonymousVolumeCount(body: Readonly<Record<string, unknown>>): number {
  const hostConfig = hostConfigOf(body);
  return (
    arrayField(hostConfig, "Binds").filter(isAnonymousBind).length +
    volumeTargets(body).length +
    arrayField(hostConfig, "Mounts").filter(isAnonymousVolumeMount).length
  );
}

function hostConfigOf(body: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const hostConfig = body["HostConfig"];
  return isJsonObject(hostConfig) ? hostConfig : {};
}

function volumeTargets(body: Readonly<Record<string, unknown>>): readonly string[] {
  const volumes = body["Volumes"];
  return isJsonObject(volumes) ? Object.keys(volumes) : [];
}

function arrayField(object: Record<string, unknown>, field: string): readonly unknown[] {
  const value = object[field];
  return Array.isArray(value) ? value : [];
}

function isAnonymousBind(entry: unknown): boolean {
  return typeof entry === "string" && !entry.includes(":");
}

function isAnonymousVolumeMount(mount: unknown): mount is Record<string, unknown> {
  return isJsonObject(mount) && mount["Type"] === "volume" && !mount["Source"];
}
