import { chmod, mkdir, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Socket } from "node:net";
import { dirname } from "node:path";
import type { Duplex } from "node:stream";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { AgentDockerBuilder } from "../docker-builder/docker-builders.ts";
import type { DockerAccessLogger } from "../docker-access-logger.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { UnixSocketPath } from "../unix-socket-path.ts";
import type { DockerProxyContext } from "./docker-request-decision.ts";
import { failRequest, relayHttpRequest } from "./http-request-relay.ts";
import { failUpgrade, relayUpgradeRequest } from "./upgrade-request-relay.ts";

/**
 * The Docker daemon proxy server: listens on the agent's private unix socket, tracks open
 * connections, and routes each request and upgrade to its relay; closing ends every connection.
 */

/** What the Docker daemon proxy needs to mediate one agent's Docker access. */
export interface DockerDaemonProxyOptions {
  /** Unix socket the sandboxed Docker client connects to. */
  readonly socketPath: UnixSocketPath;
  /** The host's Docker daemon, which receives every allowed request. */
  readonly daemon: DockerDaemonClient;
  /** The agent's Docker objects; the proxy adds and removes them as the daemon confirms. */
  readonly objects: AgentDockerObjects;
  /** The agent's Docker builder. */
  readonly dockerBuilder: AgentDockerBuilder;
  /** Receives warnings about failed requests and streams. */
  readonly logger: DockerAccessLogger;
}

/** One started Docker daemon proxy. */
export interface DockerDaemonProxy {
  readonly socketPath: UnixSocketPath;
  /** Stops listening and ends open connections. Safe to call more than once. */
  close(): Promise<void>;
}

const PROXY_DIRECTORY_MODE = 0o700;
const PROXY_SOCKET_MODE = 0o600;

/**
 * Starts the agent's Docker daemon proxy; replaces a stale socket file and makes the socket
 * private to the user.
 */
export async function startDockerDaemonProxy(
  options: DockerDaemonProxyOptions,
): Promise<DockerDaemonProxy> {
  await mkdir(dirname(options.socketPath), { recursive: true, mode: PROXY_DIRECTORY_MODE });
  await rm(options.socketPath, { force: true });
  const context = proxyContext(options);
  const sockets = new Set<Duplex>();
  const server = createServer((req, res) => {
    relayHttpRequest(req, res, context).catch((error: unknown) => failRequest(res, context, error));
  });
  server.on("connection", (socket: Socket) => track(sockets, socket));
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    track(sockets, socket);
    relayUpgradeRequest(req, socket, head, context).catch((error: unknown) =>
      failUpgrade(socket, context, error),
    );
  });
  await listen(server, options.socketPath);
  await chmod(options.socketPath, PROXY_SOCKET_MODE);
  return { socketPath: options.socketPath, close: () => closeServer(server, sockets) };
}

function proxyContext(options: DockerDaemonProxyOptions): DockerProxyContext {
  return {
    daemon: options.daemon,
    objects: options.objects,
    dockerBuilder: options.dockerBuilder,
    logger: options.logger,
    knownApiVersion: null,
  };
}

function track(sockets: Set<Duplex>, socket: Duplex): void {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
}

function listen(server: Server, socketPath: UnixSocketPath): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

async function closeServer(server: Server, sockets: Set<Duplex>): Promise<void> {
  for (const socket of sockets) socket.destroy();
  if (!server.listening) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
