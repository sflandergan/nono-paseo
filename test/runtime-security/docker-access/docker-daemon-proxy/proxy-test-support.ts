import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { agentIdFrom, type AgentId } from "../../../../src/runtime-security/agent-id.ts";
import { agentDockerObjectsFiles } from "../../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
import type { AgentDockerObjects } from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { agentPathKeyFor } from "../../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  createDockerDaemonClient,
  type DockerDaemonClient,
} from "../../../../src/runtime-security/docker-access/docker-daemon-client.ts";
import {
  createDockerBuilders,
  type AgentDockerBuilder,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builders.ts";
import { DEFAULT_DOCKER_BUILDER_IDLE_MS } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts";
import {
  dockerBuilderNameFor,
  type DockerBuilderName,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import {
  startDockerDaemonProxy,
  type DockerDaemonProxy,
} from "../../../../src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts";
import {
  parseContainerId,
  type ContainerId,
} from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  unixSocketPath,
  type UnixSocketPath,
} from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../../src/runtime-security/docker-access/volume-name.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";

/**
 * Fixtures shared by the Docker daemon proxy tests: an in-process fake daemon and proxy on a
 * temporary socket, HTTP and raw socket request helpers, and parsed replies.
 */

export const OTHER_CONTAINER_ID = "d".repeat(64);
export const UPGRADE_HEADERS = "Connection: Upgrade\r\nUpgrade: tcp\r\n";

export interface ProxyFixture {
  readonly daemon: FakeDockerDaemon;
  readonly proxy: DockerDaemonProxy;
  readonly resources: AgentDockerObjects;
  readonly warnings: string[];
  readonly builderName: DockerBuilderName;
}

export interface ProxyReply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
  readonly json: unknown;
}

export async function temporaryDirectory(t: TestContext, prefix: string): Promise<string> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(parent, prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

export function daemonClientFor(daemon: FakeDockerDaemon): DockerDaemonClient {
  return createDockerDaemonClient(unixSocketPath(daemon.socketPath, "Docker daemon socket"));
}

export function proxySocketPathIn(directory: string): UnixSocketPath {
  return unixSocketPath(join(directory, "proxy", "agent.sock"), "Docker daemon proxy socket");
}

export async function startFixture(
  t: TestContext,
  options: { readonly idleMs?: number } = {},
): Promise<ProxyFixture> {
  const directory = await temporaryDirectory(t, "docker-proxy-");
  const daemon = await startFakeDockerDaemon(directory);
  daemon.addContainer("other-db", OTHER_CONTAINER_ID);
  const paseoHome = await resolveDirectoryPath(directory, "Paseo home directory");
  const resources = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentIdFrom("agent-1"),
  );
  const warnings: string[] = [];
  const logger = { warn: (message: string) => warnings.push(message) };
  const dockerBuilders = createDockerBuilders({
    logger,
    daemonSocket: {
      available: async () => unixSocketPath(daemon.socketPath, "Docker daemon socket"),
    },
    idleMs: options.idleMs ?? DEFAULT_DOCKER_BUILDER_IDLE_MS,
  });
  const proxy = await startDockerDaemonProxy({
    socketPath: proxySocketPathIn(directory),
    daemon: daemonClientFor(daemon),
    objects: resources,
    dockerBuilder: dockerBuilders.forAgent(agentIdFrom("agent-1"), resources),
    logger,
  });
  t.after(async () => {
    dockerBuilders.close();
    await proxy.close();
    await daemon.close();
  });
  return {
    daemon,
    proxy,
    resources,
    warnings,
    builderName: dockerBuilderNameFor(agentIdFrom("agent-1")),
  };
}

/** A Docker builder that provisions nothing and watches no connections, for proxy tests of other behavior. */
export function nonProvisioningDockerBuilderFor(agentId: AgentId): AgentDockerBuilder {
  return {
    name: dockerBuilderNameFor(agentId),
    provision: async () => {},
    ensureReadyForBuild: async () => {},
    watchExecConnection: () => null,
  };
}

/** Polls `check` every 10 ms until it returns true; rejects with `label` after `ms`. */
export async function eventually(check: () => boolean, label: string, ms = 3_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

export function send(
  fixture: Pick<ProxyFixture, "proxy">,
  method: string,
  path: string,
  body?: string,
  contentType = "application/json",
): Promise<ProxyReply> {
  return new Promise((resolve, reject) => {
    const headers =
      body === undefined
        ? {}
        : { "Content-Type": contentType, "Content-Length": Buffer.byteLength(body) };
    const req = request(
      { socketPath: fixture.proxy.socketPath, method, path, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text,
            json: parseReplyJson(text),
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function parseReplyJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function anonymousVolumeNameFor(agentId: string): VolumeName {
  const name = parseVolumeName(`nono-paseo-${agentPathKeyFor(agentIdFrom(agentId))}-anon-1`);
  assert.ok(name !== null);
  return name;
}

export function messageOf(reply: ProxyReply): string {
  return (reply.json as { message: string }).message;
}

export async function createAgentContainer(
  fixture: ProxyFixture,
  name: string,
): Promise<ContainerId> {
  const reply = await send(
    fixture,
    "POST",
    `/v1.56/containers/create?name=${name}`,
    '{"Image":"alpine","Cmd":["sleep","60"]}',
  );
  assert.equal(reply.status, 201, reply.text);
  const id = parseContainerId((reply.json as { Id: string }).Id);
  assert.ok(id !== null);
  return id;
}

export function rawRequest(method: string, path: string, body = "", extraHeaders = ""): string {
  return `${method} ${path} HTTP/1.1\r\nHost: docker\r\n${extraHeaders}Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

export async function openRawConnection(fixture: ProxyFixture): Promise<Socket> {
  const socket = connect(fixture.proxy.socketPath);
  await once(socket, "connect");
  return socket;
}

/** Collects text from the socket until `done` accepts it or the socket closes. */
export function textUntil(socket: Socket, done: (text: string) => boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    const onData = (chunk: Buffer): void => {
      text += chunk.toString("utf8");
      if (done(text)) {
        socket.off("data", onData);
        resolve(text);
      }
    };
    socket.on("data", onData);
    socket.once("error", reject);
    socket.once("close", () => resolve(text));
  });
}

/** Rejects when `promise` does not settle within `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
