import { join } from "node:path";
import type { PluginHookContext, PluginHookPayload, PluginHookResult, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { agentIdFrom, type AgentId } from "../agent-id.ts";
import { applyProfile } from "../profile-application/apply-profile.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import { resolvePaseoHomeDirectory } from "../profile-application/opencode-runtime-directory.ts";
import { agentDockerObjectsFiles, type AgentDockerObjectsFiles } from "./agent-docker-objects-file.ts";
import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import { createDockerDaemonClient, type DockerDaemonClient } from "./docker-daemon-client.ts";
import { startDockerDaemonProxy, type DockerDaemonProxy } from "./docker-daemon-proxy.ts";
import { resolveDockerEndpoint } from "./docker-endpoint.ts";
import type { ContainerId, NetworkId } from "./docker-object-id.ts";
import { describeError } from "../error-description.ts";
import { unixSocketPath, type UnixSocketPath } from "./unix-socket-path.ts";
import type { VolumeName } from "./volume-name.ts";

const OPENCODE_PROVIDER = "opencode";

export interface DockerAccessDependencies {
  /** Resolves the canonical Paseo home; defaults to the trusted plugin environment's `PASEO_HOME`. */
  readonly resolvePaseoHome?: () => Promise<DirectoryPath>;
  /** Environment read for the Docker endpoint; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  /** Receives warnings, already prefixed with `nono-paseo:`; defaults to `console.warn`. */
  readonly warn?: (message: string) => void;
}

/** Docker access across the agent lifecycle for one plugin process. */
export interface DockerAccess {
  openBefore(
    payload: PluginHookPayload<"agent.open.before">,
    context: PluginHookContext,
  ): Promise<PluginHookResult<"agent.open.before">>;
  archiveAfter(payload: PluginHookPayload<"agent.archive.after">, context: PluginHookContext): Promise<void>;
  /** Closes every proxy listener and keeps every agent's Docker objects (plugin cleanup). */
  stopAll(): Promise<void>;
  /** Resolves when the plugin-start sweep, if it was started, has finished. */
  settle(): Promise<void>;
}

interface AccessState {
  readonly env: NodeJS.ProcessEnv;
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  readonly warn: (message: string) => void;
  /** Started or starting proxies by agent ID; `null` when the agent opened without Docker access. */
  readonly proxies: Map<string, Promise<DockerDaemonProxy | null>>;
  reportedUnavailable: boolean;
  sweep: Promise<void> | null;
  files: AgentDockerObjectsFiles | null;
}

/**
 * Returns the agent's proxy socket path under the Paseo home.
 *
 * Throws when the path would exceed the unix socket limit; the caller opens the agent without
 * Docker access and reports why.
 */
export function dockerSocketPathForAgent(paseoHome: string, agentId: string): UnixSocketPath {
  const socketPath = join(paseoHome, "nono-paseo", "docker", `${agentPathKeyFor(agentIdFrom(agentId))}.sock`);
  return unixSocketPath(socketPath, "Docker daemon proxy socket");
}

/**
 * Creates Docker access for one plugin process. Opening a covered agent starts or reuses its
 * proxy; archiving stops it and removes the agent's Docker objects; the first hook starts the
 * sweep for archived and missing agents in the background. Docker access never refuses a launch.
 */
export function createDockerAccess(deps: DockerAccessDependencies = {}): DockerAccess {
  const state: AccessState = {
    env: deps.env ?? process.env,
    resolvePaseoHome: deps.resolvePaseoHome ?? resolvePaseoHomeDirectory,
    warn: deps.warn ?? ((message) => console.warn(message)),
    proxies: new Map(),
    reportedUnavailable: false,
    sweep: null,
    files: null,
  };
  return {
    openBefore: (payload, context) => openBefore(state, payload.request, context),
    archiveAfter: (payload, context) => archiveAfter(state, payload.agent.id, context),
    stopAll: () => stopAll(state),
    settle: async () => {
      await state.sweep;
    },
  };
}

async function openBefore(
  state: AccessState,
  request: PluginSessionOpenRequest,
  context: PluginHookContext,
): Promise<PluginSessionOpenRequest> {
  startSweep(state, context);
  if (request.provider !== OPENCODE_PROVIDER) return request;
  const socketPath = await ensureProxy(state, request.agentId);
  return applyProfile(request, context, { dockerProxySocketPath: socketPath });
}

async function archiveAfter(state: AccessState, agentId: string, context: PluginHookContext): Promise<void> {
  startSweep(state, context);
  await stopProxy(state, agentId);
  await removeAgentObjects(state, agentIdFrom(agentId));
}

async function ensureProxy(state: AccessState, agentId: string): Promise<string | null> {
  let pending = state.proxies.get(agentId);
  if (pending === undefined) {
    pending = startProxy(state, agentId);
    state.proxies.set(agentId, pending);
  }
  const handle = await pending;
  if (handle === null && state.proxies.get(agentId) === pending) state.proxies.delete(agentId);
  return handle?.socketPath ?? null;
}

async function startProxy(state: AccessState, agentId: string): Promise<DockerDaemonProxy | null> {
  const daemonSocketPath = await availableUpstream(state);
  if (daemonSocketPath === null) return null;
  try {
    const paseoHome = await state.resolvePaseoHome();
    const socketPath = dockerSocketPathForAgent(paseoHome, agentId);
    const objects = await filesFor(state, paseoHome).load(agentIdFrom(agentId));
    return await startDockerDaemonProxy({
      socketPath,
      daemon: createDockerDaemonClient(daemonSocketPath),
      objects,
      logger: { warn: state.warn },
    });
  } catch (error) {
    state.warn(`nono-paseo: Docker proxy for agent "${agentId}" could not start (${describeError(error)}); opening without Docker access`);
    return null;
  }
}

/** The usable daemon socket, or `null`; the reason for `null` is reported once per process. */
async function availableUpstream(state: AccessState): Promise<UnixSocketPath | null> {
  const endpoint = await resolveDockerEndpoint(state.env);
  if (endpoint.available) return endpoint.socketPath;
  if (!state.reportedUnavailable) {
    state.reportedUnavailable = true;
    state.warn(`nono-paseo: ${endpoint.reason}; covered agents open without Docker access`);
  }
  return null;
}

async function stopProxy(state: AccessState, agentId: string): Promise<void> {
  const pending = state.proxies.get(agentId);
  state.proxies.delete(agentId);
  const handle = await pending;
  await handle?.close();
}

async function stopAll(state: AccessState): Promise<void> {
  await Promise.all([...state.proxies.keys()].map((agentId) => stopProxy(state, agentId)));
}

/**
 * Removes the agent's Docker objects, containers first (they use networks and volumes), then
 * networks, then volumes; deletes the file once nothing is left.
 */
async function removeAgentObjects(state: AccessState, agentId: AgentId): Promise<void> {
  const daemonSocketPath = await availableUpstream(state);
  if (daemonSocketPath === null) return;
  const daemon = createDockerDaemonClient(daemonSocketPath);
  const files = filesFor(state, await state.resolvePaseoHome());
  const objects = await files.load(agentId);
  await removeEach(state, daemon, objects.containers(), containerPath, (id) =>
    objects.remove({ kind: "container", id }),
  );
  await removeEach(state, daemon, objects.networks(), networkPath, (id) =>
    objects.remove({ kind: "network", id }),
  );
  await removeEach(state, daemon, objects.volumes(), volumePath, (name) =>
    objects.remove({ kind: "volume", name }),
  );
  if (objects.containers().length + objects.networks().length + objects.volumes().length === 0) {
    await files.delete(agentId);
  }
}

async function removeEach<Id>(
  state: AccessState,
  daemon: DockerDaemonClient,
  ids: readonly Id[],
  pathOf: (id: Id) => string,
  remove: (id: Id) => Promise<void>,
): Promise<void> {
  for (const id of ids) {
    if (await removeFromDaemon(state, daemon, pathOf(id))) await remove(id);
  }
}

function containerPath(id: ContainerId): string {
  return `/containers/${encodeURIComponent(id)}?force=1&v=1`;
}

function networkPath(id: NetworkId): string {
  return `/networks/${encodeURIComponent(id)}`;
}

function volumePath(name: VolumeName): string {
  return `/volumes/${encodeURIComponent(name)}`;
}

async function removeFromDaemon(state: AccessState, daemon: DockerDaemonClient, path: string): Promise<boolean> {
  const result = await daemon.requestJson("DELETE", path);
  if (result.reachable && (result.status < 300 || result.status === 404)) return true;
  const cause = result.reachable ? `status ${result.status}` : result.reason;
  state.warn(`nono-paseo: removing the agent's Docker object ${path} failed (${cause}); it stays saved for the next plugin start`);
  return false;
}

/** Starts the plugin-start sweep once per process, in the background. */
function startSweep(state: AccessState, context: PluginHookContext): void {
  state.sweep ??= sweep(state, context).catch((error: unknown) => {
    state.warn(`nono-paseo: the sweep of agents' Docker objects failed: ${describeError(error)}`);
  });
}

async function sweep(state: AccessState, context: PluginHookContext): Promise<void> {
  const files = filesFor(state, await state.resolvePaseoHome());
  for (const agentId of await files.agentsWithFiles()) {
    if (await isArchivedOrMissing(state, agentId, context)) await removeAgentObjects(state, agentId);
  }
}

async function isArchivedOrMissing(state: AccessState, agentId: AgentId, context: PluginHookContext): Promise<boolean> {
  try {
    const result = await context.paseo.agents.ref(agentId).refresh();
    return result === null || Boolean(result.agent.archivedAt);
  } catch (error) {
    state.warn(
      `nono-paseo: could not check agent "${agentId}" for Docker object cleanup (${describeError(error)}); keeping its Docker objects`,
    );
    return false;
  }
}

function filesFor(state: AccessState, paseoHome: DirectoryPath): AgentDockerObjectsFiles {
  state.files ??= agentDockerObjectsFiles(paseoHome, { warn: state.warn });
  return state.files;
}
