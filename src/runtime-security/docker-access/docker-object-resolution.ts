import { isJsonObject } from "./checked-json.ts";
import type { NetworkIdentity, ReferenceSet, ResolvedReferences } from "./decisions.ts";
import { parseContainerId, type ContainerId, type ExecId } from "./docker-object-id.ts";
import { upstreamJsonRequest } from "./upstream.ts";

export type Resolution =
  | { readonly reachable: true; readonly resolved: ResolvedReferences }
  | { readonly reachable: false; readonly reason: string };

/**
 * Asks the daemon what each container and network name means right now and which container each
 * exec instance runs in, with one inspect per distinct reference. A reference the daemon does not
 * answer with `200` resolves to `null`.
 */
export async function resolveDockerObjectReferences(
  socketPath: string,
  references: ReferenceSet,
): Promise<Resolution> {
  const containers = new Map<string, string | null>();
  const networks = new Map<string, NetworkIdentity | null>();
  const execs = new Map<ExecId, ContainerId | null>();
  for (const reference of new Set(references.containers)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/containers/${encodeURIComponent(reference)}/json`);
    if (!result.reachable) return result;
    containers.set(reference, result.status === 200 ? stringField(result.json, "Id") : null);
  }
  for (const reference of new Set(references.networks)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/networks/${encodeURIComponent(reference)}`);
    if (!result.reachable) return result;
    networks.set(reference, result.status === 200 ? networkIdentity(result.json) : null);
  }
  for (const execId of new Set(references.execs)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/exec/${encodeURIComponent(execId)}/json`);
    if (!result.reachable) return result;
    execs.set(execId, result.status === 200 ? parseContainerId(stringField(result.json, "ContainerID")) : null);
  }
  return {
    reachable: true,
    resolved: {
      containerId: (reference) => containers.get(reference) ?? null,
      network: (reference) => networks.get(reference) ?? null,
      containerOfExec: (execId) => execs.get(execId) ?? null,
    },
  };
}

function networkIdentity(json: unknown): NetworkIdentity | null {
  const id = stringField(json, "Id");
  const name = stringField(json, "Name");
  return id === null || name === null ? null : { id, name };
}

function stringField(json: unknown, field: string): string | null {
  return isJsonObject(json) && typeof json[field] === "string" ? json[field] : null;
}
