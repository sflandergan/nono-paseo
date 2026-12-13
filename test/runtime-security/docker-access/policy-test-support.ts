import assert from "node:assert/strict";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import { parseDockerApiVersion, type DockerApiVersion } from "../../../src/runtime-security/docker-access/docker-api-version.ts";
import type {
  AgentDockerObjectsView,
  AllowedDecision,
  DockerDecision,
  NetworkIdentity,
  ResolvedReferences,
} from "../../../src/runtime-security/docker-access/decisions.ts";
import {
  parseContainerId,
  parseExecId,
  parseNetworkId,
  type ContainerId,
  type ExecId,
  type NetworkId,
} from "../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  decideDockerRequest,
  isDecision,
  prepareDockerRequest,
  type DockerRequest,
} from "../../../src/runtime-security/docker-access/policy.ts";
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
const CONTAINER_IDS: Readonly<Record<string, string>> = {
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
export function daemonLookups(): ResolvedReferences {
  return {
    containerId: (reference) => (Object.hasOwn(CONTAINER_IDS, reference) ? (CONTAINER_IDS[reference] ?? null) : null),
    network: (reference) => (Object.hasOwn(NETWORKS, reference) ? (NETWORKS[reference] ?? null) : null),
    containerOfExec: (execId) => (Object.hasOwn(EXEC_CONTAINERS, execId) ? (EXEC_CONTAINERS[execId] ?? null) : null),
  };
}

/** The agent's Docker objects: one container, the "agent-net" network, and the "agent-data" volume. */
export function agentResources(): AgentDockerObjectsView {
  let anonymousCount = 0;
  return {
    agentId: agentIdFrom("agent-1"),
    hasContainer: (id) => id === AGENT_CONTAINER_ID,
    hasNetwork: (id) => id === AGENT_NETWORK_ID,
    hasVolume: (name) => name === "agent-data",
    reserveAnonymousVolumeName: () => volumeNameFixture(`nono-paseo-agenthash-anon-${(anonymousCount += 1)}`),
  };
}

/** Runs a request through both policy stages with the fake daemon's answers. */
export function decide(
  request: Partial<DockerRequest>,
  resources: AgentDockerObjectsView = agentResources(),
  lookups: ResolvedReferences = daemonLookups(),
): DockerDecision {
  const prepared = prepareDockerRequest({
    method: "GET",
    path: "/_ping",
    query: new URLSearchParams(),
    body: null,
    daemonApiVersion: testApiVersion("1.56"),
    ...request,
  });
  return isDecision(prepared) ? prepared : decideDockerRequest(prepared, resources, lookups);
}

export function assertAllowed(decision: DockerDecision): AllowedDecision {
  assert.equal(decision.outcome, "allow", JSON.stringify(decision));
  return decision as AllowedDecision;
}

export function assertRefused(decision: DockerDecision, pattern: RegExp): void {
  assert.equal(decision.outcome, "deny", JSON.stringify(decision));
  assert.match(decision.outcome === "deny" ? decision.reason : "", pattern);
}

export function assertOutcome(decision: DockerDecision, outcome: DockerDecision["outcome"]): void {
  assert.equal(decision.outcome, outcome, JSON.stringify(decision));
}

/** Reads a value from the forwarded JSON body by field path, e.g. `forwardedField(d, "HostConfig", "Binds")`. */
export function forwardedField(decision: DockerDecision, ...path: string[]): unknown {
  const allowed = assertAllowed(decision);
  assert.ok(allowed.forwardBody !== null, "the allowed request forwards a JSON body");
  let value: unknown = JSON.parse(allowed.forwardBody);
  for (const key of path) {
    value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  }
  return value;
}
