import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import type { PluginLogger } from "../../plugin-logger.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerImageId } from "../docker-image-id.ts";
import { lookUpDockerImageId, lookUpDockerImageIds } from "../docker-image-lookup.ts";
import {
  DOCKER_HUB_HOST,
  dockerRegistryHostOf,
  type DockerImageName,
  type DockerRegistryHost,
} from "../docker-image-name.ts";
import type { ContainerId } from "../docker-object-id.ts";
import { restartDockerBuilderContainer } from "./docker-builder-container.ts";
import { runInDockerBuilder } from "./docker-builder-exec.ts";
import { copyDockerImage } from "./docker-image-copy.ts";
import {
  openDockerImageMirrorChannel,
  type DockerImageMirrorChannel,
} from "./docker-image-mirror-channel.ts";
import { addDockerRegistryHosts, keepOnlyImageCopies } from "./docker-image-mirror-scripts.ts";

/**
 * The plugin's side of one agent's Docker image mirror: makes the mirror ready before a build and
 * provides the daemon images it asks for.
 */

/** One agent's Docker image mirror. */
export interface DockerImageMirror {
  /**
   * Does what is missing before a build: adds Docker registry hosts, removes outdated image copies,
   * and opens the Docker image mirror channel. Concurrent calls share one run. Never rejects; a
   * failed step is logged.
   */
  ensureReady(containerId: ContainerId): Promise<void>;
  /** Closes the channel for now, because the container stops or restarts. `ensureReady` opens it again. */
  closeChannel(): void;
  /** Closes the channel for good, because the agent is archived or the plugin closes. `ensureReady` then does nothing. */
  shutDown(): void;
}

/** What one agent's Docker image mirror needs. */
export interface DockerImageMirrorDependencies {
  readonly agentId: AgentId;
  readonly daemon: () => Promise<DockerDaemonClient>;
  /** Whether an exec connection of the agent into its Docker builder is open: a build may be running. */
  readonly hasOpenConnection: () => boolean;
  readonly logger: PluginLogger;
}

const STEPS_TIMEOUT_MS = 10_000;
const COPY_TIMEOUT_MS = 10 * 60_000;

/** Creates the plugin's side of one agent's Docker image mirror. */
export function createDockerImageMirror(deps: DockerImageMirrorDependencies): DockerImageMirror {
  const copies = new Map<string, Promise<void>>();
  let channel: DockerImageMirrorChannel | null = null;
  let ensuring: Promise<void> | null = null;
  let shutDown = false;
  /** The last removal of outdated copies that succeeded, so an unchanged set starts no command. */
  let keptCopies: string | null = null;
  let stepsSignal: AbortSignal = new AbortController().signal;

  return {
    ensureReady(containerId) {
      if (shutDown) return Promise.resolve();
      ensuring ??= runEnsureReady(containerId).finally(() => {
        ensuring = null;
      });
      return ensuring;
    },
    closeChannel,
    shutDown() {
      shutDown = true;
      closeChannel();
    },
  };

  function closeChannel(): void {
    channel?.close();
    channel = null;
  }

  async function runEnsureReady(containerId: ContainerId): Promise<void> {
    const steps = new AbortController();
    const timer = setTimeout(
      () => steps.abort(new Error(`no answer within ${STEPS_TIMEOUT_MS} ms`)),
      STEPS_TIMEOUT_MS,
    );
    stepsSignal = steps.signal;
    try {
      const images = await step("listing the daemon's images", async () =>
        lookUpDockerImageIds(await deps.daemon()),
      );
      if (images !== null && !shutDown && !steps.signal.aborted) {
        await step("adding Docker registry hosts", () =>
          listDockerRegistryHosts(containerId, [...images.keys()]),
        );
      }
      if (images !== null && !shutDown && !steps.signal.aborted) {
        const ids = [...new Set(images.values())].sort();
        await step("removing outdated image copies", () => removeOutdatedCopies(containerId, ids));
      }
    } finally {
      clearTimeout(timer);
      stepsSignal = new AbortController().signal;
    }
    if (shutDown) return;
    await step("opening the Docker image mirror channel", () => openChannel(containerId));
  }

  /** Runs one step within the deadline; a failure is logged and returns `null`. */
  async function step<T>(description: string, run: () => Promise<T>): Promise<T | null> {
    if (shutDown) return null;
    try {
      return await untilAborted(run(), stepsSignal);
    } catch (error) {
      if (!shutDown) {
        deps.logger.warn(
          `nono-paseo: ${description} for agent "${deps.agentId}" failed (${describeError(error)}); builds may not find the daemon's images`,
        );
      }
      return null;
    }
  }

  /** Adds the Docker registry hosts of the names when they are not all configured yet. */
  async function listDockerRegistryHosts(
    containerId: ContainerId,
    names: readonly DockerImageName[],
  ): Promise<void> {
    const hosts = registryHostsOf(names);
    if (hosts.length === 0) return;
    const daemon = await deps.daemon();
    const result = await runInDockerBuilder(
      daemon,
      containerId,
      addDockerRegistryHosts(hosts),
      stepsSignal,
    );
    if (result === "configured") return;
    if (result !== "restart") throw new Error("the Docker builder sent an unexpected answer");
    if (deps.hasOpenConnection()) {
      throw new Error(
        `the Docker builder must restart to use images from ${hosts.join(", ")}, but a build is running`,
      );
    }
    closeChannel();
    await restartDockerBuilderContainer(daemon, containerId);
  }

  /** Removes copies of images without a name in the daemon, unless a build may be running. */
  async function removeOutdatedCopies(
    containerId: ContainerId,
    ids: readonly DockerImageId[],
  ): Promise<void> {
    if (deps.hasOpenConnection()) return;
    const sorted = [...new Set(ids)].sort();
    const wanted = [containerId, ...sorted].join(" ");
    if (wanted === keptCopies) return;
    const result = await runInDockerBuilder(
      await deps.daemon(),
      containerId,
      keepOnlyImageCopies(sorted),
      stepsSignal,
    );
    if (result !== "removed") throw new Error("the Docker builder sent an unexpected answer");
    keptCopies = wanted;
  }

  async function openChannel(containerId: ContainerId): Promise<void> {
    if (shutDown || channel?.isOpen() === true) return;
    const daemon = await deps.daemon();
    if (shutDown) return;
    const opened = await openDockerImageMirrorChannel(daemon, containerId, (name) =>
      provideDockerImage(containerId, name),
    );
    if (shutDown) {
      opened.close();
      return;
    }
    channel = opened;
  }

  /** Copies the image the name points to now and returns it once the mirror can serve it. */
  async function provideDockerImage(
    containerId: ContainerId,
    name: DockerImageName,
  ): Promise<DockerImageId | null> {
    try {
      const daemon = await deps.daemon();
      const id = await lookUpDockerImageId(daemon, name);
      if (id === null) return null;
      await copyOnce(daemon, containerId, id);
      return id;
    } catch (error) {
      if (!shutDown) {
        deps.logger.warn(
          `nono-paseo: copying the image ${name} into the Docker builder of agent "${deps.agentId}" failed (${describeError(error)}); the build looks for it in its registry`,
        );
      }
      return null;
    }
  }

  /** Shares one copy of an image ID in one container, and forgets it when the copy fails. */
  function copyOnce(
    daemon: DockerDaemonClient,
    containerId: ContainerId,
    id: DockerImageId,
  ): Promise<void> {
    const key = `${containerId} ${id}`;
    let copy = copies.get(key);
    if (copy === undefined) {
      copy = copyDockerImage(daemon, containerId, id, AbortSignal.timeout(COPY_TIMEOUT_MS)).finally(
        () => copies.delete(key),
      );
      copies.set(key, copy);
    }
    return copy;
  }
}

/** Rejects with the signal's reason when it aborts before `promise` settles. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

/** The Docker registry hosts of the image names, without `docker.io`, which BuildKit always lists. */
function registryHostsOf(names: readonly DockerImageName[]): readonly DockerRegistryHost[] {
  const hosts = new Set<DockerRegistryHost>();
  for (const name of names) hosts.add(dockerRegistryHostOf(name));
  hosts.delete(DOCKER_HUB_HOST);
  return [...hosts].sort();
}
