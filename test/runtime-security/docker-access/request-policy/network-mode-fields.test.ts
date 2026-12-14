import assert from "node:assert/strict";
import test from "node:test";
import type { DockerFieldPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy.ts";
import type { DockerObjectReferences } from "../../../../src/runtime-security/docker-access/request-policy/docker-object-references.ts";
import { noDockerObjectReferences } from "../../../../src/runtime-security/docker-access/request-policy/docker-object-references.ts";
import type { Deny } from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import {
  containerNamespaceMode,
  endpointsConfig,
  networkMode,
} from "../../../../src/runtime-security/docker-access/request-policy/route-policies/container-create/network-mode-fields.ts";
import type { ResolvedDockerObjects } from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  OTHER_NETWORK_ID,
  resolvedObjects,
  snapshot,
} from "./request-policy-test-support.ts";

/** The network mode, namespace mode, and endpoint map fields of the container create policy. */

const ipcMode = containerNamespaceMode(["", "none", "private", "shareable"]);
const pidMode = containerNamespaceMode([""]);

function denialOf(
  policy: DockerFieldPolicy,
  value: unknown,
  field: string,
  daemon: ResolvedDockerObjects = resolvedObjects(),
): Deny {
  const denial = policy.review(value, field, snapshot(), daemon);
  assert.ok(denial !== null, `expected ${String(value)} to be denied`);
  return denial;
}

function allowed(
  policy: DockerFieldPolicy,
  value: unknown,
  field: string,
  daemon: ResolvedDockerObjects = resolvedObjects(),
): void {
  assert.equal(policy.review(value, field, snapshot(), daemon), null);
}

function forwarded(
  policy: DockerFieldPolicy,
  value: unknown,
  daemon: ResolvedDockerObjects = resolvedObjects(),
): unknown {
  assert.ok(policy.forward !== undefined);
  return policy.forward(value, daemon);
}

function referencesOf(policy: DockerFieldPolicy, value: unknown): DockerObjectReferences {
  assert.ok(policy.references !== undefined);
  return policy.references(value);
}

test("[container-create] networkMode accepts an absent value, the daemon default, bridge, none, and empty", () => {
  for (const value of [undefined, null, "", "default", "bridge", "none"]) {
    allowed(networkMode, value, "NetworkMode");
  }
});

test("[container-create] networkMode denies a non-string", () => {
  const denial = denialOf(networkMode, 42, "NetworkMode");
  assert.equal(denial.status, "forbidden");
  assert.equal(denial.reason, "NetworkMode must be a string");
});

test("[container-create] networkMode denies the host network", () => {
  const denial = denialOf(networkMode, "host", "NetworkMode");
  assert.equal(denial.status, "forbidden");
  assert.equal(denial.reason, "NetworkMode host is not allowed for sandboxed containers");
});

test("[container-create] networkMode allows the agent's container namespace and forwards its full ID", () => {
  allowed(networkMode, "container:agent-db", "NetworkMode");
  assert.equal(forwarded(networkMode, "container:agent-db"), `container:${AGENT_CONTAINER_ID}`);
});

test("[container-create] networkMode denies another agent's container namespace", () => {
  const denial = denialOf(networkMode, "container:other-db", "NetworkMode");
  assert.equal(denial.status, "forbidden");
  assert.equal(
    denial.reason,
    "NetworkMode shares the namespace of a container that does not belong to this agent",
  );
});

test("[container-create] networkMode denies a malformed or unknown container not-found", () => {
  const malformed = denialOf(networkMode, "container:a/b", "NetworkMode");
  assert.equal(malformed.status, "not-found");
  assert.equal(malformed.reason, "no such container: a/b");
  const unknown = denialOf(networkMode, "container:missing", "NetworkMode");
  assert.equal(unknown.status, "not-found");
  assert.equal(unknown.reason, "no such container: missing");
});

test("[container-create] networkMode allows the agent's network and forwards its full ID", () => {
  allowed(networkMode, "agent-net", "NetworkMode");
  assert.equal(forwarded(networkMode, "agent-net"), AGENT_NETWORK_ID);
});

test("[container-create] networkMode denies another agent's network", () => {
  const denial = denialOf(networkMode, "other-net", "NetworkMode");
  assert.equal(denial.status, "forbidden");
  assert.equal(
    denial.reason,
    'NetworkMode names network "other-net", which does not belong to this agent',
  );
});

test("[container-create] networkMode denies a malformed or unknown network not-found", () => {
  const malformed = denialOf(networkMode, "a/b", "NetworkMode");
  assert.equal(malformed.status, "not-found");
  assert.equal(malformed.reason, "no such network: a/b");
  const unknown = denialOf(networkMode, "missing-net", "NetworkMode");
  assert.equal(unknown.status, "not-found");
  assert.equal(unknown.reason, "no such network: missing-net");
});

test("[container-create] networkMode references the container or network it names", () => {
  assert.deepEqual(referencesOf(networkMode, "container:agent-db"), {
    ...noDockerObjectReferences,
    containers: ["agent-db"],
  });
  assert.deepEqual(referencesOf(networkMode, "agent-net"), {
    ...noDockerObjectReferences,
    networks: ["agent-net"],
  });
  for (const value of ["", "default", "bridge", "none", "host", "container:a/b"]) {
    assert.deepEqual(referencesOf(networkMode, value), noDockerObjectReferences);
  }
});

test("[container-create] containerNamespaceMode accepts its listed values", () => {
  for (const value of ["", "none", "private", "shareable"]) {
    allowed(ipcMode, value, "IpcMode");
  }
  allowed(ipcMode, undefined, "IpcMode");
  allowed(pidMode, "", "PidMode");
});

test("[container-create] containerNamespaceMode denies a value outside its list", () => {
  const ipcDenial = denialOf(ipcMode, "host", "IpcMode");
  assert.equal(ipcDenial.status, "forbidden");
  assert.equal(ipcDenial.reason, 'IpcMode value "host" is not allowed for sandboxed containers');
  const pidDenial = denialOf(pidMode, "host", "PidMode");
  assert.equal(pidDenial.status, "forbidden");
  assert.equal(pidDenial.reason, 'PidMode value "host" is not allowed for sandboxed containers');
});

test("[container-create] containerNamespaceMode denies a non-string", () => {
  const denial = denialOf(pidMode, 42, "PidMode");
  assert.equal(denial.status, "forbidden");
  assert.equal(denial.reason, "PidMode must be a string");
});

test("[container-create] containerNamespaceMode allows the agent's container and forwards its full ID", () => {
  allowed(ipcMode, "container:agent-db", "IpcMode");
  assert.equal(forwarded(ipcMode, "container:agent-db"), `container:${AGENT_CONTAINER_ID}`);
});

test("[container-create] containerNamespaceMode denies another agent's container", () => {
  const denial = denialOf(ipcMode, "container:other-db", "IpcMode");
  assert.equal(denial.status, "forbidden");
  assert.equal(
    denial.reason,
    "IpcMode shares the namespace of a container that does not belong to this agent",
  );
});

test("[container-create] containerNamespaceMode denies a malformed container not-found", () => {
  const denial = denialOf(pidMode, "container:a/b", "PidMode");
  assert.equal(denial.status, "not-found");
  assert.equal(denial.reason, "no such container: a/b");
});

test("[container-create] containerNamespaceMode references the container it names", () => {
  assert.deepEqual(referencesOf(ipcMode, "container:agent-db"), {
    ...noDockerObjectReferences,
    containers: ["agent-db"],
  });
  assert.deepEqual(referencesOf(ipcMode, "shareable"), noDockerObjectReferences);
});

test("[container-create] endpoint keys accept the predefined networks and an absent value", () => {
  for (const value of [undefined, null]) {
    allowed(endpointsConfig, value, "EndpointsConfig");
  }
  const endpoints = JSON.parse('{"":{},"default":{},"bridge":{},"none":{}}');
  allowed(endpointsConfig, endpoints, "EndpointsConfig");
});

test("[container-create] predefined endpoint keys are forwarded unchanged", () => {
  const endpoints = JSON.parse('{"":{},"default":{},"bridge":{},"none":{}}') as Record<
    string,
    unknown
  >;
  const result = forwarded(endpointsConfig, endpoints) as Record<string, unknown>;
  assert.deepEqual(Object.keys(result), ["", "default", "bridge", "none"]);
  assert.equal(Object.getPrototypeOf(result), null);
});

test("[container-create] endpoint keys require an object", () => {
  const denial = denialOf(endpointsConfig, [], "EndpointsConfig");
  assert.equal(denial.status, "forbidden");
  assert.equal(denial.reason, "EndpointsConfig must be an object");
});

test("[container-create] an endpoint key naming the agent's network is forwarded by full ID", () => {
  const endpoints = { "agent-net": { Aliases: ["db"] } };
  allowed(endpointsConfig, endpoints, "EndpointsConfig");
  const result = forwarded(endpointsConfig, endpoints) as Record<string, unknown>;
  assert.deepEqual(Object.keys(result), [AGENT_NETWORK_ID]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    [AGENT_NETWORK_ID]: { Aliases: ["db"] },
  });
  assert.equal(Object.getPrototypeOf(result), null);
});

test("[container-create] an endpoint key naming another agent's network is denied", () => {
  const denial = denialOf(endpointsConfig, { "other-net": {} }, "EndpointsConfig");
  assert.equal(denial.status, "forbidden");
  assert.equal(denial.reason, 'network "other-net" does not belong to this agent');
});

test("[container-create] an endpoint key naming the host network is denied", () => {
  const denial = denialOf(endpointsConfig, { host: {} }, "EndpointsConfig");
  assert.equal(denial.status, "forbidden");
  assert.equal(denial.reason, "joining the host network is not allowed");
});

test("[container-create] an endpoint key that is a malformed network is denied not-found", () => {
  const denial = denialOf(endpointsConfig, { "a/b": {} }, "EndpointsConfig");
  assert.equal(denial.status, "not-found");
  assert.equal(denial.reason, "no such network: a/b");
});

test("[container-create] endpoint references are the networks the keys name", () => {
  const endpoints = JSON.parse('{"agent-net":{},"bridge":{},"__skip":{}}') as Record<
    string,
    unknown
  >;
  assert.deepEqual(referencesOf(endpointsConfig, endpoints), {
    ...noDockerObjectReferences,
    networks: ["agent-net", "__skip"],
  });
});

test("[container-create] a __proto__ endpoint key is resolved as data and never a prototype", () => {
  const endpoints = JSON.parse('{"__proto__":{"Aliases":["x"]}}') as Record<string, unknown>;
  const base = resolvedObjects();
  const daemon: ResolvedDockerObjects = {
    ...base,
    network: (reference) =>
      reference === "__proto__"
        ? { id: AGENT_NETWORK_ID, name: "agent-net" }
        : base.network(reference),
  };
  allowed(endpointsConfig, endpoints, "EndpointsConfig", daemon);
  const result = forwarded(endpointsConfig, endpoints, daemon) as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(result), null);
  assert.deepEqual(Object.keys(result), [AGENT_NETWORK_ID]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    [AGENT_NETWORK_ID]: { Aliases: ["x"] },
  });
  assert.equal(({} as Record<string, unknown>)["x"], undefined);
});

test("[container-create] another endpoint key than the agent's network is denied when it resolves elsewhere", () => {
  const daemon = resolvedObjects({
    networks: { "agent-net": { id: OTHER_NETWORK_ID, name: "agent-net" } },
  });
  const denial = denialOf(endpointsConfig, { "agent-net": {} }, "EndpointsConfig", daemon);
  assert.equal(denial.status, "forbidden");
  assert.equal(denial.reason, 'network "agent-net" does not belong to this agent');
});
