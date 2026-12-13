import { join } from "node:path";
import type { PluginHookContext, PluginHookPayload, PluginHookResult, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { agentIdFrom } from "../agent-id.ts";
import { applyProfile } from "../profile-application/apply-profile.ts";
import { resolvePaseoHomeDirectory } from "../profile-application/opencode-runtime-directory.ts";
import {
  createAgentDockerResourceStore,
  type AgentDockerResources,
  type AgentDockerResourceStore,
} from "./agent-docker-resources.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import { resolveDockerEndpoint } from "./docker-endpoint.ts";
import { startDockerProxy, type DockerProxyHandle } from "./proxy.ts";
import { unixSocketPath, type UnixSocketPath } from "./unix-socket-path.ts";
import { describeError, upstreamJsonRequest } from "./upstream.ts";

const OPENCODE_PROVIDER = "opencode";

export interface DockerAccessDependencies {
  /** Resolves the canonical Paseo home; defaults to the trusted plugin environment's `PASEO_HOME`. */
  readonly resolvePaseoHome?: () => Promise<string>;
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
  /** Closes every proxy listener and keeps all agent Docker resources (plugin cleanup). */
  stopAll(): Promise<void>;
  /** Resolves when the plugin-start sweep, if it was started, has finished. */
  settle(): Promise<void>;
}

interface AccessState {
  readonly env: NodeJS.ProcessEnv;
  readonly resolvePaseoHome: () => Promise<string>;
  readonly warn: (message: string) => void;
  /** Started or starting proxies by agent ID; `null` when the agent opened without Docker access. */
  readonly proxies: Map<string, Promise<DockerProxyHandle | null>>;
  reportedUnavailable: boolean;
  sweep: Promise<void> | null;
  store: AgentDockerResourceStore | null;
}

/** One removal pass: containers first (they use networks and volumes), then networks, then volumes. */
const REMOVAL_ORDER = [
  {
    list: (resources: AgentDockerResources) => resources.containers(),
    path: (id: string) => `/containers/${encodeURIComponent(id)}?force=1&v=1`,
    forget: (resources: AgentDockerResources, id: string) => resources.removeContainer(id),
  },
  {
    list: (resources: AgentDockerResources) => resources.networks(),
    path: (id: string) => `/networks/${encodeURIComponent(id)}`,
    forget: (resources: AgentDockerResources, id: string) => resources.removeNetwork(id),
  },
  {
    list: (resources: AgentDockerResources) => resources.volumes(),
    path: (name: string) => `/volumes/${encodeURIComponent(name)}`,
    forget: (resources: AgentDockerResources, name: string) => resources.removeVolume(name),
  },
] as const;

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

export function agentDockerResourceDirectory(paseoHome: string): string {
  return join(paseoHome, "nono-paseo", "docker", "agents");
}

/**
 * Creates Docker access for one plugin process. Opening a covered agent starts or reuses its
 * proxy; archiving stops it and removes the agent's Docker resources; the first hook starts the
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
    store: null,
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
  await removeAgentResources(state, agentId);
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

async function startProxy(state: AccessState, agentId: string): Promise<DockerProxyHandle | null> {
  const upstreamSocketPath = await availableUpstream(state);
  if (upstreamSocketPath === null) return null;
  try {
    const paseoHome = await state.resolvePaseoHome();
    const socketPath = dockerSocketPathForAgent(paseoHome, agentId);
    const resources = await storeFor(state, paseoHome).load(agentId);
    return await startDockerProxy({ socketPath, upstreamSocketPath, resources, onWarning: state.warn });
  } catch (error) {
    state.warn(`nono-paseo: Docker proxy for agent "${agentId}" could not start (${describeError(error)}); opening without Docker access`);
    return null;
  }
}

/** The usable daemon socket, or `null`; the reason for `null` is reported once per process. */
async function availableUpstream(state: AccessState): Promise<string | null> {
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

/** Removes the agent's recorded resources in `REMOVAL_ORDER`; deletes the record once nothing is left. */
async function removeAgentResources(state: AccessState, agentId: string): Promise<void> {
  const upstreamSocketPath = await availableUpstream(state);
  if (upstreamSocketPath === null) return;
  const store = storeFor(state, await state.resolvePaseoHome());
  const resources = await store.load(agentId);
  for (const kind of REMOVAL_ORDER) {
    for (const id of kind.list(resources)) {
      if (await removeFromDaemon(state, upstreamSocketPath, kind.path(id))) await kind.forget(resources, id);
    }
  }
  if (resources.containers().length + resources.networks().length + resources.volumes().length === 0) {
    await store.delete(agentId);
  }
}

async function removeFromDaemon(state: AccessState, socketPath: string, path: string): Promise<boolean> {
  const result = await upstreamJsonRequest(socketPath, "DELETE", path);
  if (result.reachable && (result.status < 300 || result.status === 404)) return true;
  const cause = result.reachable ? `status ${result.status}` : result.reason;
  state.warn(`nono-paseo: removing Docker resource ${path} failed (${cause}); it stays recorded for the next plugin start`);
  return false;
}

/** Starts the plugin-start sweep once per process, in the background. */
function startSweep(state: AccessState, context: PluginHookContext): void {
  state.sweep ??= sweep(state, context).catch((error: unknown) => {
    state.warn(`nono-paseo: Docker resource sweep failed: ${describeError(error)}`);
  });
}

async function sweep(state: AccessState, context: PluginHookContext): Promise<void> {
  const agentIds = await storeFor(state, await state.resolvePaseoHome()).listAgentIds();
  for (const agentId of agentIds) {
    if (await isArchivedOrMissing(state, agentId, context)) await removeAgentResources(state, agentId);
  }
}

async function isArchivedOrMissing(state: AccessState, agentId: string, context: PluginHookContext): Promise<boolean> {
  try {
    const result = await context.paseo.agents.ref(agentId).refresh();
    return result === null || Boolean(result.agent.archivedAt);
  } catch (error) {
    state.warn(`nono-paseo: could not check agent "${agentId}" for Docker resource cleanup (${describeError(error)}); keeping its resources`);
    return false;
  }
}

function storeFor(state: AccessState, paseoHome: string): AgentDockerResourceStore {
  state.store ??= createAgentDockerResourceStore(agentDockerResourceDirectory(paseoHome), state.warn);
  return state.store;
}
