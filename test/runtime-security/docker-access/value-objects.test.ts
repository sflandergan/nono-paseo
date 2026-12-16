import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  parseDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
} from "../../../src/runtime-security/docker-access/docker-api-version.ts";
import {
  parseContainerId,
  parseExecId,
  parseNetworkId,
} from "../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  containerReference,
  networkReference,
  type ContainerReference,
} from "../../../src/runtime-security/docker-access/docker-object-reference.ts";
import {
  MAX_SOCKET_PATH_LENGTH,
  unixSocketPath,
} from "../../../src/runtime-security/docker-access/unix-socket-path.ts";
import {
  isGeneratedVolumeName,
  parseVolumeName,
} from "../../../src/runtime-security/docker-access/volume-name.ts";

test("a container is identified only by its 64-character full ID", () => {
  const fullId = "a".repeat(64);
  assert.equal(parseContainerId(fullId), fullId);
  for (const rejected of ["web", fullId.slice(0, 12), "A".repeat(64), 42, null]) {
    assert.equal(parseContainerId(rejected), null);
  }
});

test("a network ID is the daemon's full or swarm-scoped identifier", () => {
  const fullId = "b".repeat(64);
  assert.equal(parseNetworkId(fullId), fullId);
  const swarmScopedId = "0123456789abcdefghijklmno";
  assert.equal(parseNetworkId(swarmScopedId), swarmScopedId);
  for (const rejected of [
    "bridge",
    fullId.slice(0, 24),
    "b".repeat(26),
    "B".repeat(64),
    "0123456789ABCDEFGHIJKLMNO",
    null,
  ]) {
    assert.equal(parseNetworkId(rejected), null);
  }
});

test("an exec instance is identified only by its 64-character full ID", () => {
  const fullId = "c".repeat(64);
  assert.equal(parseExecId(fullId), fullId);
  for (const rejected of ["exec-1", fullId.slice(0, 12), "C".repeat(64), 42, null]) {
    assert.equal(parseExecId(rejected), null);
  }
});

test("a container reference cannot carry a path separator", () => {
  assert.equal(containerReference("web"), "web");
  assert.equal(containerReference("a1b2c3d4e5f6"), "a1b2c3d4e5f6");
  for (const rejected of ["", "a/b", "a\\b", "a\0b"]) {
    assert.equal(containerReference(rejected), null);
  }
});

test("a network reference cannot carry a path separator", () => {
  assert.equal(networkReference("agent-net"), "agent-net");
  for (const rejected of ["", "a/b", "a\\b", "a\0b"]) {
    assert.equal(networkReference(rejected), null);
  }
});

test("a network reference is not a container reference", () => {
  const network = networkReference("agent-net");
  // @ts-expect-error a network reference must never be resolved as a container
  const asContainer: ContainerReference | null = network;
  assert.equal(asContainer, network);
});

test("a volume name follows Docker's naming rule", () => {
  for (const accepted of ["data", "nono-paseo-0123456789abcdef-anon-1", "agent_cache.1"]) {
    assert.equal(parseVolumeName(accepted), accepted);
  }
  for (const rejected of ["/etc", "~/x", ".hidden", "a", "", 42]) {
    assert.equal(parseVolumeName(rejected), null);
  }
});

test("a generated volume name is recognised by its reserved prefix", () => {
  const generated = parseVolumeName("nono-paseo-0123456789abcdef-anon-1");
  const ordinary = parseVolumeName("project-data");
  assert.ok(generated !== null);
  assert.ok(ordinary !== null);
  assert.equal(isGeneratedVolumeName(generated), true);
  assert.equal(isGeneratedVolumeName(ordinary), false);
});

test("an API version is a major and minor number", () => {
  assert.equal(parseDockerApiVersion("1.56"), "1.56");
  assert.equal(parseDockerApiVersion("10.0"), "10.0");
  for (const rejected of ["1.56.0", "v1.56", "1", "", 1.56, null]) {
    assert.equal(parseDockerApiVersion(rejected), null);
  }
});

test("an API version newer than the Reviewed Docker API version compares as newer", () => {
  const newer = parseDockerApiVersion("1.57");
  assert.ok(newer !== null);
  assert.ok(compareDockerApiVersions(newer, REVIEWED_DOCKER_API_VERSION) > 0);
});

test("API versions compare numerically, not as text", () => {
  const older = parseDockerApiVersion("1.9");
  const newer = parseDockerApiVersion("1.10");
  assert.ok(older !== null && newer !== null);
  assert.ok(compareDockerApiVersions(older, newer) < 0);
});

test("the older of two API versions is chosen", () => {
  const older = parseDockerApiVersion("1.47");
  assert.ok(older !== null);
  assert.equal(olderDockerApiVersion(REVIEWED_DOCKER_API_VERSION, older), older);
  assert.equal(olderDockerApiVersion(older, REVIEWED_DOCKER_API_VERSION), older);
});

test("a socket path at the unix limit is accepted", () => {
  const socketPath = `/${"a".repeat(MAX_SOCKET_PATH_LENGTH - 1)}`;
  assert.equal(unixSocketPath(socketPath, "Docker daemon socket"), socketPath);
});

test("a relative socket path is refused with its role named", () => {
  assert.throws(
    () => unixSocketPath("run/docker.sock", "Docker daemon socket"),
    /Docker daemon socket/,
  );
});

test("a Docker daemon proxy socket path longer than 100 bytes is refused with its role named", () => {
  const socketPath = `/${"a".repeat(MAX_SOCKET_PATH_LENGTH)}`;
  assert.throws(
    () => unixSocketPath(socketPath, "Docker daemon proxy socket"),
    /Docker daemon proxy socket.*100 bytes/,
  );
});

test("the agent path key is stable and file-name safe", () => {
  const agentId = agentIdFrom("agent-1");
  const key = agentPathKeyFor(agentId);
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.equal(key, "6ff3b3bd11c44cac");
  assert.equal(agentPathKeyFor(agentId), key);
});
