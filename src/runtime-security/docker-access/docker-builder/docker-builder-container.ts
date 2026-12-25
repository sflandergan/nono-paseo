import type { AgentId } from "../../agent-id.ts";
import { isJsonObject } from "../../json-object.ts";
import type { DockerDaemonAnswer, DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";
import { parseDockerImageReference, type DockerImageReference } from "../docker-image-reference.ts";
import { parseContainerId, type ContainerId } from "../docker-object-id.ts";
import { OWNER_LABEL } from "../request-policy/owner-label.ts";
import { DOCKER_BUILDER_IMAGE } from "./docker-builder-image.ts";
import { dockerBuilderNameFor } from "./docker-builder-name.ts";
import { dockerBuilderStartScript } from "./docker-image-mirror-scripts.ts";

/**
 * The Docker builder's container: its fixed security configuration (ADR 0004) and the daemon calls
 * that create, inspect, start, restart, stop, and remove it on the agent's behalf.
 */

/** What provisioning needs to know about a Docker builder container. */
export interface DockerBuilderContainerState {
  /** The image reference the container was created from. */
  readonly image: DockerImageReference;
  readonly running: boolean;
  /** The container's `HostConfig.SecurityOpt` entries; empty when the daemon reports none. */
  readonly securityOpt: readonly string[];
  /** The container's entrypoint followed by its command. */
  readonly startCommand: readonly string[];
}

/**
 * The daemon created the container, or the Docker builder name is already held by another
 * container.
 */
export type DockerBuilderCreation =
  { readonly kind: "created"; readonly id: ContainerId } | { readonly kind: "name-conflict" };

/**
 * The only security options the Docker builder widens; agents cannot request them. Rootless
 * BuildKit's user namespace is blocked by Docker's default seccomp profile and by AppArmor's
 * user-namespace restriction on Ubuntu hosts, so both profiles must be unconfined.
 */
export const DOCKER_BUILDER_SECURITY_OPTS: readonly string[] = [
  "seccomp=unconfined",
  "apparmor=unconfined",
];

/**
 * `sh -c` with the start script; the script ends by exec'ing
 * `rootlesskit buildkitd --oci-worker-no-process-sandbox` with the mirror's BuildKit configuration.
 */
export const DOCKER_BUILDER_START_COMMAND: readonly string[] = [
  "sh",
  "-c",
  dockerBuilderStartScript(),
];

/**
 * Whether the container is what the plugin creates today: the pinned image, the widened security
 * options, and the current start command. Any other Docker builder is out of date and is replaced.
 */
export function isCurrentDockerBuilder(state: DockerBuilderContainerState): boolean {
  return (
    state.image === DOCKER_BUILDER_IMAGE &&
    isDockerBuilderSecurityOpt(state.securityOpt) &&
    isSameList(state.startCommand, DOCKER_BUILDER_START_COMMAND)
  );
}

/** Whether the options are exactly the Docker builder's widened security options. */
export function isDockerBuilderSecurityOpt(options: readonly string[]): boolean {
  return isSameList(options, DOCKER_BUILDER_SECURITY_OPTS);
}

/**
 * Creates the agent's Docker builder container, stopped, and returns `created` with its ID.
 * Returns `name-conflict` when the Docker builder name is already in use (the daemon's 409) and
 * throws for any other refusal.
 */
export async function createDockerBuilderContainer(
  daemon: DockerDaemonClient,
  agentId: AgentId,
): Promise<DockerBuilderCreation> {
  const name = encodeURIComponent(dockerBuilderNameFor(agentId));
  const answer = await daemon.requestJson(
    "POST",
    `/containers/create?name=${name}`,
    JSON.stringify(dockerBuilderContainerBody(agentId)),
  );
  if (answer.reachable && answer.status === 409) return { kind: "name-conflict" };
  const id =
    answer.reachable && answer.status === 201 && isJsonObject(answer.json)
      ? parseContainerId(answer.json["Id"])
      : null;
  if (id === null) throw daemonFailure("creating the Docker builder container", answer);
  return { kind: "created", id };
}

/** Reads the container's image, security options, start command, and running state; `null` when it is missing. */
export async function inspectDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<DockerBuilderContainerState | null> {
  const answer = await daemon.requestJson("GET", `/containers/${id}/json`);
  if (answer.reachable && answer.status === 404) return null;
  const state = answer.reachable && answer.status === 200 ? readState(answer.json) : null;
  if (state === null) throw daemonFailure("inspecting the Docker builder container", answer);
  return state;
}

/**
 * Finds the agent's Docker builder by its name when the container holding that name is the
 * builder the plugin created for this agent, or `null` when the name is unused or held by
 * anything else.
 *
 * Ownership is decided by the plugin-only configuration, not by the name: the owner label must be
 * the agent's ID, the image the pinned Docker builder image, and `HostConfig.SecurityOpt` exactly
 * `["seccomp=unconfined", "apparmor=unconfined"]`. The Docker request policy fixes the owner label
 * to the agent and refuses those security options, so only the plugin can create a container that
 * matches. The container may still be out of date, because an earlier plugin version created it.
 */
export async function findDockerBuilderContainerByName(
  daemon: DockerDaemonClient,
  agentId: AgentId,
): Promise<ContainerId | null> {
  const name = encodeURIComponent(dockerBuilderNameFor(agentId));
  const answer = await daemon.requestJson("GET", `/containers/${name}/json`);
  if (answer.reachable && answer.status === 404) return null;
  if (answer.reachable && answer.status === 200) return readBuilderId(answer.json, agentId);
  throw daemonFailure("inspecting the Docker builder name", answer);
}

/** Starts the container; one that already runs is not an error. */
export async function startDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<void> {
  const answer = await daemon.requestJson("POST", `/containers/${id}/start`);
  if (!isOneOf(answer, [204, 304])) {
    throw daemonFailure("starting the Docker builder container", answer);
  }
}

/** Restarts the running container, which keeps its files and build cache. */
export async function restartDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<void> {
  const answer = await daemon.requestJson("POST", `/containers/${id}/restart`);
  if (!isOneOf(answer, [204])) {
    throw daemonFailure("restarting the Docker builder container", answer);
  }
}

/** Stops the container; one that is stopped or gone is not an error. */
export async function stopDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<void> {
  const answer = await daemon.requestJson("POST", `/containers/${id}/stop`);
  if (!isOneOf(answer, [204, 304, 404])) {
    throw daemonFailure("stopping the Docker builder container", answer);
  }
}

/** Force-removes the container and its anonymous volumes; one that is already gone is not an error. */
export async function removeDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<void> {
  const answer = await daemon.requestJson("DELETE", `/containers/${id}?force=1&v=1`);
  if (!isOneOf(answer, [204, 404])) {
    throw daemonFailure("removing the Docker builder container", answer);
  }
}

/**
 * The container create body of an agent's Docker builder: the Docker image mirror and then rootless
 * BuildKit without its process sandbox, `seccomp=unconfined` and `apparmor=unconfined` as the only
 * widened options (rootless BuildKit needs a user namespace, which Docker's default seccomp profile
 * and Ubuntu's AppArmor user-namespace restriction block), and nothing else added — no capabilities,
 * host mounts, devices, restart policy, or non-default network. Only the plugin sends this; the
 * Docker request policy still refuses both options from agents.
 */
function dockerBuilderContainerBody(agentId: AgentId): Readonly<Record<string, unknown>> {
  return {
    Image: DOCKER_BUILDER_IMAGE,
    Entrypoint: DOCKER_BUILDER_START_COMMAND.slice(0, 2),
    Cmd: DOCKER_BUILDER_START_COMMAND.slice(2),
    Labels: { [OWNER_LABEL]: agentId },
    HostConfig: { SecurityOpt: [...DOCKER_BUILDER_SECURITY_OPTS] },
  };
}

function readState(json: unknown): DockerBuilderContainerState | null {
  if (!isJsonObject(json)) return null;
  const config = json["Config"];
  const state = json["State"];
  if (!isJsonObject(config) || !isJsonObject(state)) return null;
  const image = parseDockerImageReference(config["Image"]);
  const running = state["Running"];
  return image !== null && typeof running === "boolean"
    ? {
        image,
        running,
        securityOpt: securityOptOf(json),
        startCommand: [...stringsOf(config["Entrypoint"]), ...stringsOf(config["Cmd"])],
      }
    : null;
}

function readBuilderId(json: unknown, agentId: AgentId): ContainerId | null {
  if (!isJsonObject(json)) return null;
  const config = json["Config"];
  const hostConfig = json["HostConfig"];
  if (!isJsonObject(config) || !isJsonObject(hostConfig)) return null;
  const labels = config["Labels"];
  if (!isJsonObject(labels) || labels[OWNER_LABEL] !== agentId) return null;
  if (parseDockerImageReference(config["Image"]) !== DOCKER_BUILDER_IMAGE) return null;
  if (!isDockerBuilderSecurityOpt(securityOptOf(json))) return null;
  return parseContainerId(json["Id"]);
}

/** The string entries of an inspect reply's `HostConfig.SecurityOpt`; empty when it has none. */
function securityOptOf(json: Record<string, unknown>): string[] {
  const hostConfig = json["HostConfig"];
  if (!isJsonObject(hostConfig)) return [];
  return stringsOf(hostConfig["SecurityOpt"]);
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function isSameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function isOneOf(answer: DockerDaemonAnswer, statuses: readonly number[]): boolean {
  return answer.reachable && statuses.includes(answer.status);
}
