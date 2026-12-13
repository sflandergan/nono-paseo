import assert from "node:assert/strict";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import { parseDockerApiVersion, type DockerApiVersion } from "../../../src/runtime-security/docker-access/docker-api-version.ts";
import {
  withCompletedBody,
  type Allow,
  type DenialStatus,
  type Deny,
  type DockerPolicyDecision,
} from "../../../src/runtime-security/docker-access/docker-policy-decision.ts";
import {
  parseContainerId,
  parseExecId,
  parseNetworkId,
  type ContainerId,
  type ExecId,
  type NetworkId,
} from "../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  type NetworkIdentity,
  type ResolvedDockerObjects,
} from "../../../src/runtime-security/docker-access/docker-object-resolution.ts";
import {
  isDenied,
  judgeDockerRequest,
  readDockerRequest,
  type AgentDockerObjectsView,
  type DockerRequest,
  type DockerRequestReading,
} from "../../../src/runtime-security/docker-access/docker-request-policy.ts";
import { parseVolumeName, type VolumeName } from "../../../src/runtime-security/docker-access/volume-name.ts";

export const AGENT_CONTAINER_ID = containerIdFixture("c");
export const OTHER_CONTAINER_ID = containerIdFixture("d");
export const AGENT_NETWORK_ID = networkIdFixture("a");
export const OTHER_NETWORK_ID = networkIdFixture("e");
export const BRIDGE_NETWORK_ID = networkIdFixture("1");
export const HOST_NETWORK_ID = networkIdFixture("3");
export const AGENT_EXEC_ID = execIdFixture("f");
export const OTHER_EXEC_ID = execIdFixture("e");

function containerIdFixture(character: string): ContainerId {
  const id = parseContainerId(character.repeat(64));
  assert.ok(id !== null);
  return id;
}

function networkIdFixture(character: string): NetworkId {
  const id = parseNetworkId(character.repeat(64));
  assert.ok(id !== null);
  return id;
}

function execIdFixture(character: string): ExecId {
  const id = parseExecId(character.repeat(64));
  assert.ok(id !== null);
  return id;
}

function volumeNameFixture(name: string): VolumeName {
  const volumeName = parseVolumeName(name);
  assert.ok(volumeName !== null);
  return volumeName;
}

/** Parses a daemon API version for a test; the literal must have the `major.minor` form. */
export function testApiVersion(value: string): DockerApiVersion {
  const version = parseDockerApiVersion(value);
  assert.ok(version !== null, `test Docker API version ${value} is invalid`);
  return version;
}

/** Names the fake daemon knows; "reused-name" once named an agent container but now names another. */
const CONTAINER_IDS: Readonly<Record<string, ContainerId>> = {
  [AGENT_CONTAINER_ID]: AGENT_CONTAINER_ID,
  cccccccccccc: AGENT_CONTAINER_ID,
  "agent-db": AGENT_CONTAINER_ID,
  plain: AGENT_CONTAINER_ID,
  [OTHER_CONTAINER_ID]: OTHER_CONTAINER_ID,
  dddddddddddd: OTHER_CONTAINER_ID,
  "other-db": OTHER_CONTAINER_ID,
  "reused-name": OTHER_CONTAINER_ID,
};

const NETWORKS: Readonly<Record<string, NetworkIdentity>> = {
  "agent-net": { id: AGENT_NETWORK_ID, name: "agent-net" },
  [AGENT_NETWORK_ID]: { id: AGENT_NETWORK_ID, name: "agent-net" },
  "other-net": { id: OTHER_NETWORK_ID, name: "other-net" },
  bridge: { id: BRIDGE_NETWORK_ID, name: "bridge" },
  [BRIDGE_NETWORK_ID]: { id: BRIDGE_NETWORK_ID, name: "bridge" },
  host: { id: HOST_NETWORK_ID, name: "host" },
  [HOST_NETWORK_ID]: { id: HOST_NETWORK_ID, name: "host" },
};

const EXEC_CONTAINERS: Readonly<Record<string, ContainerId>> = {
  [AGENT_EXEC_ID]: AGENT_CONTAINER_ID,
  [OTHER_EXEC_ID]: OTHER_CONTAINER_ID,
};

/** What the fake daemon answers when the proxy looks up a container, network, or exec instance. */
export function daemonLookups(): ResolvedDockerObjects {
  return {
    containerId: (reference) => CONTAINER_IDS[reference] ?? null,
    network: (reference) => NETWORKS[reference] ?? null,
    containerOfExec: (execId) => EXEC_CONTAINERS[execId] ?? null,
  };
}

/**
 * The agent's Docker objects: one container, the "agent-net" network, and the "agent-data" volume.
 * The anonymous volume counter lets a test complete a container create the way the proxy does.
 */
export type AgentDockerObjectsFixture = AgentDockerObjectsView & {
  reserveAnonymousVolumeName(): VolumeName;
};

export function agentResources(): AgentDockerObjectsFixture {
  let anonymousCount = 0;
  return {
    agentId: agentIdFrom("agent-1"),
    hasContainer: (id) => id === AGENT_CONTAINER_ID,
    hasNetwork: (id) => id === AGENT_NETWORK_ID,
    hasVolume: (name) => name === "agent-data",
    reserveAnonymousVolumeName: () => volumeNameFixture(`nono-paseo-agenthash-anon-${(anonymousCount += 1)}`),
  };
}

/** Reads a request with the test defaults; the caller inspects a denial instead of failing. */
export function readRequest(request: Partial<DockerRequest>): DockerRequestReading | Deny {
  return readDockerRequest({
    method: "GET",
    path: "/_ping",
    query: new URLSearchParams(),
    body: null,
    daemonApiVersion: testApiVersion("1.56"),
    ...request,
  });
}

/** Applies the generated anonymous volume names exactly as the Docker daemon proxy does. */
export function completeAnonymousVolumes(
  judged: DockerPolicyDecision,
  resources: AgentDockerObjectsFixture,
): DockerPolicyDecision {
  if (judged.outcome !== "allow" || judged.completeBody === null) return judged;
  const names = Array.from({ length: judged.anonymousVolumeSlots }, () => resources.reserveAnonymousVolumeName());
  return withCompletedBody(judged, names);
}

/** Runs a request through both policy stages with the fake daemon's answers and proxy completion. */
export function decide(
  request: Partial<DockerRequest>,
  resources: AgentDockerObjectsFixture = agentResources(),
  lookups: ResolvedDockerObjects = daemonLookups(),
): DockerPolicyDecision {
  const reading = readRequest(request);
  return isDenied(reading) ? reading : completeAnonymousVolumes(judgeDockerRequest(reading, resources, lookups), resources);
}

export function assertAllowed(judged: DockerPolicyDecision): Allow {
  assert.equal(judged.outcome, "allow", JSON.stringify(judged));
  return judged as Allow;
}

export function assertRefused(judged: DockerPolicyDecision, pattern: RegExp): void {
  assert.equal(judged.outcome, "deny", JSON.stringify(judged));
  assert.match(judged.outcome === "deny" ? judged.reason : "", pattern);
}

export function assertStatus(judged: DockerPolicyDecision, status: DenialStatus): Deny {
  assert.equal(judged.outcome, "deny", JSON.stringify(judged));
  const denied = judged as Deny;
  assert.equal(denied.status, status, JSON.stringify(judged));
  return denied;
}

/** Reads a value from the forwarded JSON body by field path, e.g. `forwardedField(d, "HostConfig", "Binds")`. */
export function forwardedField(judged: DockerPolicyDecision, ...path: string[]): unknown {
  const allowed = assertAllowed(judged);
  assert.ok(allowed.forwardBody !== null, "the allowed request forwards a JSON body");
  let value: unknown = JSON.parse(allowed.forwardBody);
  for (const key of path) {
    value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  }
  return value;
}
