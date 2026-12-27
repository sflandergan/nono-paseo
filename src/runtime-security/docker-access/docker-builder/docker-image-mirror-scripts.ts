import type { DockerImageId } from "../docker-image-id.ts";
import type { DockerRegistryHost } from "../docker-image-name.ts";
import start from "../../../docker/docker-image-mirror/start.sh" with { type: "text" };
import serve from "../../../docker/docker-image-mirror/serve.sh" with { type: "text" };
import channel from "../../../docker/docker-image-mirror/channel.sh" with { type: "text" };
import store from "../../../docker/docker-image-mirror/store.sh" with { type: "text" };
import removeCopies from "../../../docker/docker-image-mirror/remove-copies.sh" with { type: "text" };
import listHosts from "../../../docker/docker-image-mirror/list-hosts.sh" with { type: "text" };

/**
 * The shell scripts of the Docker image mirror, which run inside the Docker builder with the pinned
 * image's own busybox, and the commands that run them. Every command receives the mirror's
 * directories and address as environment variables.
 */

/** Program and arguments of an exec in the Docker builder. The functions below only build it. */
export type DockerBuilderCommand = readonly string[];

/** Holds the scripts, the host list, BuildKit's configuration, and the copies; survives restarts. */
const MIRROR_DIRECTORY = "$HOME/docker-image-mirror";

/** Holds pipes and the ready mark. It is on a tmpfs, so every container start begins without them. */
const RUN_DIRECTORY = "/dev/shm/docker-image-mirror";

/** The mirror's address on the Docker builder's loopback interface. */
const MIRROR_HOST = "127.0.0.1";
const MIRROR_PORT = "39514";

/** The shell files, except `start.sh`, which the start script writes into the Docker builder. */
const SCRIPTS: Readonly<
  Record<"serve" | "channel" | "store" | "remove-copies" | "list-hosts", string>
> = {
  serve,
  channel,
  store,
  "remove-copies": removeCopies,
  "list-hosts": listHosts,
};

/** The Docker image mirror's own loopback address; it is not a mirrored Docker registry host. */
export const DOCKER_IMAGE_MIRROR_ADDRESS: string = `${MIRROR_HOST}:${MIRROR_PORT}`;

/**
 * The text the container starts with: it exports the variables, creates the mirror's directories,
 * writes all of `SCRIPTS` to files, and continues with `start.sh`.
 */
export function dockerBuilderStartScript(): string {
  return [
    "set -eu",
    environmentExports(),
    'mkdir -p "$MIRROR_DIRECTORY/images" "$RUN_DIRECTORY"',
    ...Object.entries(SCRIPTS).map(writeScript),
    start,
  ].join("\n");
}

/** Runs the channel script: it prints the mirror's image requests and reads the plugin's answers from stdin. */
export function openMirrorChannel(): DockerBuilderCommand {
  return scriptCommand("channel");
}

/** Runs the store script: it saves the image archive from stdin as an image copy, unless that copy exists. */
export function storeImageCopy(id: DockerImageId): DockerBuilderCommand {
  return scriptCommand("store", copyNameOf(id));
}

/** Runs the remove-copies script: it deletes every image copy except those of these images. */
export function deleteImageCopiesExcluding(ids: readonly DockerImageId[]): DockerBuilderCommand {
  return scriptCommand("remove-copies", ...ids.map(copyNameOf));
}

/** Runs the list-hosts script: it adds the hosts to the host list and prints whether BuildKit needs a restart. */
export function addDockerRegistryHosts(hosts: readonly DockerRegistryHost[]): DockerBuilderCommand {
  return scriptCommand("list-hosts", ...hosts);
}

/** The directory name of an image copy: the image ID without `sha256:`. */
export function copyNameOf(id: DockerImageId): string {
  return id.slice("sha256:".length);
}

/** Runs a script once the container's start command has written the scripts. */
function scriptCommand(script: keyof typeof SCRIPTS, ...args: readonly string[]): string[] {
  const run = `${environmentExports()}
until [ -f "$RUN_DIRECTORY/ready" ]; do sleep 0.1; done
exec sh "$MIRROR_DIRECTORY/$0.sh" "$@"`;
  return ["sh", "-c", run, script, ...args];
}

function environmentExports(): string {
  return [
    `export MIRROR_DIRECTORY="${MIRROR_DIRECTORY}"`,
    `export RUN_DIRECTORY="${RUN_DIRECTORY}"`,
    `export MIRROR_HOST="${MIRROR_HOST}"`,
    `export MIRROR_PORT="${MIRROR_PORT}"`,
  ].join("\n");
}

function writeScript([name, text]: [string, string]): string {
  return `cat > "$MIRROR_DIRECTORY/${name}.sh" <<'END_OF_SCRIPT'\n${text}END_OF_SCRIPT\n`;
}
