import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";
import { parseDockerImageReference, type DockerImageReference } from "../docker-image-reference.ts";

/**
 * The pinned image of the Docker builder and making it present in the daemon's image store.
 */

/** Makes the pinned Docker builder image present in the daemon. */
export interface DockerBuilderImage {
  /**
   * Resolves once the daemon has the image, pulling it when missing; concurrent calls share one
   * pull. Rejects with the reason when the daemon is unreachable or the pull fails.
   */
  ensurePresent(daemon: DockerDaemonClient): Promise<void>;
}

const DOCKER_BUILDER_IMAGE_REPOSITORY = "moby/buildkit";

/**
 * The multi-platform index digest of `moby/buildkit:rootless` resolved on 2026-12-16. The
 * reference carries no tag: the daemon matches by digest, and "rootless" is a property of it.
 */
const DOCKER_BUILDER_IMAGE_DIGEST =
  "sha256:0d706fe3ed5604c894881c3c2b15a15f786f90520c3e40d3954b93c03db52585";

const pinnedDockerBuilderImage = parseDockerImageReference(
  `${DOCKER_BUILDER_IMAGE_REPOSITORY}@${DOCKER_BUILDER_IMAGE_DIGEST}`,
);
if (pinnedDockerBuilderImage === null) {
  throw new Error("The pinned Docker builder image must be a valid image reference.");
}

/** The image reference every Docker builder container is created from. */
export const DOCKER_BUILDER_IMAGE: DockerImageReference = pinnedDockerBuilderImage;

/** Creates the Docker builder image, whose pulls are shared plugin-wide. */
export function createDockerBuilderImage(): DockerBuilderImage {
  let inFlight: Promise<void> | null = null;
  return {
    ensurePresent(daemon) {
      inFlight ??= makePresent(daemon).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

async function makePresent(daemon: DockerDaemonClient): Promise<void> {
  if (await isPresent(daemon)) return;
  const query = new URLSearchParams({
    fromImage: DOCKER_BUILDER_IMAGE_REPOSITORY,
    tag: DOCKER_BUILDER_IMAGE_DIGEST,
  });
  const pulled = await daemon.requestJson("POST", `/images/create?${query.toString()}`);
  if (!pulled.reachable || pulled.status !== 200) {
    throw daemonFailure(`pulling ${DOCKER_BUILDER_IMAGE}`, pulled);
  }
  // A pull that fails after it started still answers 200; only the image's presence proves it.
  if (!(await isPresent(daemon))) {
    throw new Error(`pulling ${DOCKER_BUILDER_IMAGE} did not make the image available`);
  }
}

async function isPresent(daemon: DockerDaemonClient): Promise<boolean> {
  const answer = await daemon.requestJson("GET", `/images/${DOCKER_BUILDER_IMAGE}/json`);
  if (answer.reachable && answer.status === 200) return true;
  if (answer.reachable && answer.status === 404) return false;
  throw daemonFailure(`inspecting ${DOCKER_BUILDER_IMAGE}`, answer);
}
