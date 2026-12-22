import assert from "node:assert/strict";
import { agentIdFrom, type AgentId } from "../../../../src/runtime-security/agent-id.ts";
import type { AgentDockerObjectsSnapshot } from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import type { DockerWorkspaceVolume } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import type { MountPermission } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/mount-permission.ts";
import {
  parseDockerApiVersion,
  type DockerApiVersion,
} from "../../../../src/runtime-security/docker-access/docker-api-version.ts";
import type { DockerFieldPolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy.ts";
import {
  isDeny,
  type Allow,
  type DenialStatus,
  type Deny,
  type DockerPolicyDecision,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import {
  parseContainerId,
  parseExecId,
  parseNetworkId,
  type ContainerId,
  type ExecId,
  type NetworkId,
} from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  type AgentDockerObjectChange,
  type DaemonResponseContext,
  type DockerRequestBody,
  type DockerRequest,
  type DockerRoutePolicy,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policy.ts";
import {
  type ExecInstanceIdentity,
  type HostBindSourceResolution,
  type NetworkIdentity,
  type ResolvedDockerObjects,
} from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../../src/runtime-security/docker-access/volume-name.ts";

/**
 * Fixtures shared by the Docker request policy tests: value-object IDs, an agent snapshot, the
 * daemon's answers, fake route policies, the request-policy pipeline, and forwarding and denial
 * assertions.
 */

export const AGENT_CONTAINER_ID = containerIdFixture("c");
export const OTHER_CONTAINER_ID = containerIdFixture("d");
export const AGENT_NETWORK_ID = networkIdFixture("a");
export const OTHER_NETWORK_ID = networkIdFixture("e");
export const BRIDGE_NETWORK_ID = networkIdFixture("1");
export const NONE_NETWORK_ID = networkIdFixture("2");
export const HOST_NETWORK_ID = networkIdFixture("3");
export const AGENT_EXEC_ID = execIdFixture("f");
export const OTHER_EXEC_ID = execIdFixture("e");
export const UNKNOWN_EXEC_ID = execIdFixture("9");
export const AGENT_VOLUME_NAME = volumeNameFixture("agent-data");
export const OTHER_VOLUME_NAME = volumeNameFixture("other-data");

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

export interface SnapshotOptions {
  readonly agentId?: AgentId;
  readonly containers?: readonly ContainerId[];
  readonly networks?: readonly NetworkId[];
  readonly volumes?: readonly VolumeName[];
  readonly mountPermission?: MountPermission;
  readonly dockerWorkspaceVolume?: DockerWorkspaceVolume | null;
}

/** The agent's objects: one container, the "agent-net" network, and the "agent-data" volume. */
export function snapshot(options: SnapshotOptions = {}): AgentDockerObjectsSnapshot {
  return {
    agentId: options.agentId ?? agentIdFrom("agent-1"),
    containers: new Set(options.containers ?? [AGENT_CONTAINER_ID]),
    networks: new Set(options.networks ?? [AGENT_NETWORK_ID]),
    volumes: new Set(options.volumes ?? [AGENT_VOLUME_NAME]),
    mountPermission: options.mountPermission ?? { allowed: false, reason: "not granted" },
    dockerWorkspaceVolume: options.dockerWorkspaceVolume ?? null,
  };
}

const CONTAINERS: Readonly<Record<string, ContainerId>> = {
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
  [OTHER_NETWORK_ID]: { id: OTHER_NETWORK_ID, name: "other-net" },
  bridge: { id: BRIDGE_NETWORK_ID, name: "bridge" },
  [BRIDGE_NETWORK_ID]: { id: BRIDGE_NETWORK_ID, name: "bridge" },
  none: { id: NONE_NETWORK_ID, name: "none" },
  [NONE_NETWORK_ID]: { id: NONE_NETWORK_ID, name: "none" },
  host: { id: HOST_NETWORK_ID, name: "host" },
  [HOST_NETWORK_ID]: { id: HOST_NETWORK_ID, name: "host" },
};

const EXEC_INSTANCES: Readonly<Record<string, ExecInstanceIdentity>> = {
  [AGENT_EXEC_ID]: { id: AGENT_EXEC_ID, containerId: AGENT_CONTAINER_ID },
  [OTHER_EXEC_ID]: { id: OTHER_EXEC_ID, containerId: OTHER_CONTAINER_ID },
};

export interface ResolvedObjectOptions {
  readonly containers?: Readonly<Record<string, ContainerId | null>>;
  readonly networks?: Readonly<Record<string, NetworkIdentity | null>>;
  readonly execInstances?: Readonly<Record<string, ExecInstanceIdentity | null>>;
  readonly existingVolumes?: readonly VolumeName[];
  readonly hostBindSources?: Readonly<Record<string, HostBindSourceResolution>>;
  readonly selinux?: boolean | null;
}

/** What the fake daemon answers when the proxy looks up a container, network, exec, or volume. */
export function resolvedObjects(options: ResolvedObjectOptions = {}): ResolvedDockerObjects {
  const containers: Readonly<Record<string, ContainerId | null>> = {
    ...CONTAINERS,
    ...options.containers,
  };
  const networks: Readonly<Record<string, NetworkIdentity | null>> = {
    ...NETWORKS,
    ...options.networks,
  };
  const execInstances: Readonly<Record<string, ExecInstanceIdentity | null>> = {
    ...EXEC_INSTANCES,
    ...options.execInstances,
  };
  const volumes = new Set(options.existingVolumes ?? [AGENT_VOLUME_NAME, OTHER_VOLUME_NAME]);
  return {
    containerId: (reference) => containers[reference] ?? null,
    network: (reference) => networks[reference] ?? null,
    execInstance: (execId) => execInstances[execId] ?? null,
    volumeExists: (name) => volumes.has(name),
    hostBindSource: (source) => options.hostBindSources?.[source] ?? null,
    daemonReportsSelinux: () => (options.selinux === undefined ? false : options.selinux),
  };
}

export interface FakePolicyOptions {
  readonly name?: string;
  readonly methods?: readonly string[];
  readonly path?: string;
  readonly queryParameters?: DockerFieldPolicies;
  readonly requestBody?: DockerRequestBody;
  readonly decide?: DockerRoutePolicy["decide"];
  readonly daemonResponse?: DockerRoutePolicy["daemonResponse"];
}

/** A route policy for a test; defaults to `GET /_ping` with no fields and no decision. */
export function fakePolicy(options: FakePolicyOptions = {}): DockerRoutePolicy {
  return {
    route: {
      name: options.name ?? "fake-route",
      methods: options.methods ?? ["GET"],
      path: options.path ?? "/_ping",
    },
    queryParameters: options.queryParameters ?? {},
    requestBody: options.requestBody ?? { kind: "none" },
    ...(options.decide === undefined ? {} : { decide: options.decide }),
    ...(options.daemonResponse === undefined ? {} : { daemonResponse: options.daemonResponse }),
  };
}

export interface ForwardingExpectation {
  readonly path: string;
  readonly query?: string;
  readonly body?: unknown;
}

/** Asserts an allow and the exact forwarded path, query string, and parsed JSON body. */
export function assertAllowsForwarding(
  decision: DockerPolicyDecision,
  expected: ForwardingExpectation,
): Allow {
  assert.equal(decision.decision, "allow", JSON.stringify(decision));
  assert.equal(decision.request.path, expected.path);
  assert.equal(decision.request.query.toString(), expected.query ?? "");
  if (expected.body === undefined) {
    assert.equal(decision.request.body, null);
    return decision;
  }
  assert.equal(typeof decision.request.body, "string", "the forwarded body is JSON text");
  assert.deepEqual(JSON.parse(decision.request.body as string), expected.body);
  return decision;
}

export interface DenialExpectation {
  readonly status: DenialStatus;
  readonly reason: string | RegExp;
}

/** Asserts a denial with the exact status and a reason compared exactly or by pattern. */
export function assertDenies(
  decision: DockerPolicyDecision,
  expected: DenialExpectation,
  message?: string,
): Deny {
  const context =
    message === undefined ? JSON.stringify(decision) : `${message}: ${JSON.stringify(decision)}`;
  assert.equal(decision.decision, "deny", context);
  assert.equal(decision.status, expected.status, context);
  if (typeof expected.reason === "string") assert.equal(decision.reason, expected.reason, context);
  else assert.match(decision.reason, expected.reason, context);
  return decision;
}

export interface RequestOptions {
  readonly method?: string;
  readonly path: string;
  readonly query?: string;
  readonly bodyText?: string | null;
}

export interface DecideOptions extends RequestOptions {
  /** The daemon's API version used to judge the request; defaults to the test version 1.56. */
  readonly daemonApiVersion?: DockerApiVersion;
}

/**
 * The request-policy pipeline over one route-policy registry: `read` fails the test on a denial,
 * `decide` returns it, and the reply helpers invoke a route's response handling.
 */
export function requestPolicyFor(policies: readonly DockerRoutePolicy[]): {
  readonly read: (request: RequestOptions) => DockerRequest;
  readonly decide: (
    request: DecideOptions,
    resolved?: ResolvedDockerObjects,
  ) => DockerPolicyDecision;
  readonly routePolicy: (name: string) => DockerRoutePolicy;
  readonly replyBody: (
    name: string,
    daemonBody: unknown,
    request: DockerRequest,
    version?: DockerApiVersion,
  ) => unknown;
  readonly replyChanges: (
    name: string,
    daemonBody: unknown,
    request: DockerRequest,
  ) => readonly AgentDockerObjectChange[];
} {
  const policy = createDockerRequestPolicy(policies);
  return {
    read: (request) => readRequestOrFail(policy, request),
    decide: (request, resolved = resolvedObjects()) => decideRequest(policy, request, resolved),
    routePolicy: (name) => routePolicyNamed(policies, name),
    replyBody: (name, daemonBody, request, version) =>
      replyBodyWith(policies, name, daemonBody, request, version),
    replyChanges: (name, daemonBody, request) =>
      replyChangesWith(policies, name, daemonBody, request),
  };
}

/** The query string after `URLSearchParams` re-encodes it for forwarding. */
export function forwardedQuery(query: string): string {
  return new URLSearchParams(query).toString();
}

function readRequestOrFail(
  policy: ReturnType<typeof createDockerRequestPolicy>,
  request: RequestOptions,
): DockerRequest {
  const dockerRequest = matchAndReadRequest(policy, request);
  if (isDeny(dockerRequest)) assert.fail(JSON.stringify(dockerRequest));
  return dockerRequest;
}

function decideRequest(
  policy: ReturnType<typeof createDockerRequestPolicy>,
  request: DecideOptions,
  resolved: ResolvedDockerObjects,
): DockerPolicyDecision {
  const dockerRequest = matchAndReadRequest(policy, request);
  if (isDeny(dockerRequest)) return dockerRequest;
  return policy.judgeDockerRequest(
    dockerRequest,
    snapshot(),
    resolved,
    request.daemonApiVersion ?? testApiVersion("1.56"),
  );
}

function matchAndReadRequest(
  policy: ReturnType<typeof createDockerRequestPolicy>,
  request: RequestOptions,
): DockerRequest | Deny {
  const matched = policy.matchDockerRoute(request.method ?? "GET", request.path);
  if (isDeny(matched)) return matched;
  return policy.readDockerRequest(matched, {
    query: new URLSearchParams(request.query ?? ""),
    bodyText: request.bodyText ?? null,
  });
}

function routePolicyNamed(policies: readonly DockerRoutePolicy[], name: string): DockerRoutePolicy {
  const found = policies.find((entry) => entry.route.name === name);
  assert.ok(found !== undefined, `missing route policy ${name}`);
  return found;
}

function replyBodyWith(
  policies: readonly DockerRoutePolicy[],
  name: string,
  daemonBody: unknown,
  request: DockerRequest,
  version: DockerApiVersion = testApiVersion("1.56"),
): unknown {
  const handler = routePolicyNamed(policies, name).daemonResponse?.body;
  assert.ok(handler !== undefined);
  return handler(daemonBody, snapshot(), responseContext(request, version));
}

function replyChangesWith(
  policies: readonly DockerRoutePolicy[],
  name: string,
  daemonBody: unknown,
  request: DockerRequest,
): readonly AgentDockerObjectChange[] {
  const handler = routePolicyNamed(policies, name).daemonResponse?.changes;
  assert.ok(handler !== undefined);
  return handler(daemonBody, responseContext(request));
}

function responseContext(
  request: DockerRequest,
  version: DockerApiVersion = testApiVersion("1.56"),
): DaemonResponseContext {
  return {
    request,
    dockerObjects: resolvedObjects(),
    daemonApiVersion: version,
    reservedVolumeNames: [],
  };
}
