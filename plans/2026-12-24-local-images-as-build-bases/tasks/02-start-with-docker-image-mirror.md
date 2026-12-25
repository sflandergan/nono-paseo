# Task 02: Start Docker builders with a Docker image mirror

**Objective:** Every Docker builder runs the Docker image mirror before BuildKit, and Docker builders that start differently are replaced.

**Depends on:** Task 01 (`DockerImageId`, `DockerRegistryHost`)

**Files:**
- Create: `src/docker/docker-image-mirror/start.sh` — runs at every container start; prepares the mirror and becomes BuildKit
- Create: `src/docker/docker-image-mirror/serve.sh` — answers one registry request
- Create: `src/docker/docker-image-mirror/channel.sh` — passes image requests to the plugin and answers back
- Create: `src/docker/docker-image-mirror/store.sh` — saves an image archive as an image copy
- Create: `src/docker/docker-image-mirror/remove-copies.sh` — deletes image copies that are no longer needed
- Create: `src/docker/docker-image-mirror/list-hosts.sh` — adds Docker registry hosts to the host list
- Create: `src/shell-script.d.ts` — tells TypeScript that an imported `.sh` file is a string
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts` — imports the shell files as text, builds the start script from them, and builds the exec commands that run them
- Modify: `package.json` — the `test` script runs `node --experimental-import-text --test …`
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts` — owns the start command and the check for an outdated Docker builder
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts` — replaces outdated Docker builders
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts` — containers have an entrypoint and a command
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`

**Declarations:**

```ts
// shell-script.d.ts
declare module "*.sh" { const text: string; export default text; }

// docker-image-mirror-scripts.ts
import serve from "../../../docker/docker-image-mirror/serve.sh" with { type: "text" }; // one import per script
/** The shell files, except `start.sh`, which the start script writes into the Docker builder. */
const SCRIPTS: Readonly<Record<"serve" | "channel" | "store" | "remove-copies" | "list-hosts", string>>;
/** The text the container starts with: it exports the variables, creates the mirror's directories, writes all of `SCRIPTS` to files, and continues with `start.sh`. */
function dockerBuilderStartScript(): string;
/** Program and arguments of an exec in the Docker builder. The functions below only build it; Task 03 runs it. */
type DockerBuilderCommand = readonly string[];
/** Runs the channel script: it prints the mirror's image requests and reads the plugin's answers from stdin. */
function openMirrorChannel(): DockerBuilderCommand;
/** Runs the store script: it saves the image archive from stdin as an image copy, unless that copy exists. */
function storeImageCopy(id: DockerImageId): DockerBuilderCommand;
/** Runs the remove-copies script: it deletes every image copy except those of these images. */
function keepOnlyImageCopies(ids: readonly DockerImageId[]): DockerBuilderCommand;
/** Runs the list-hosts script: it adds the hosts to the host list and prints whether BuildKit needs a restart. */
function addDockerRegistryHosts(hosts: readonly DockerRegistryHost[]): DockerBuilderCommand;
/** The directory name of an image copy: the image ID without `sha256:`. */
function copyNameOf(id: DockerImageId): string;

// docker-builder-container.ts
/** `sh -c` with the start script; the script ends in `rootlesskit buildkitd --oci-worker-no-process-sandbox`. */
const DOCKER_BUILDER_START_COMMAND: readonly string[];
interface DockerBuilderContainerState {
  readonly image: DockerImageReference;
  readonly running: boolean;
  readonly securityOpt: readonly string[];
  /** The entrypoint followed by the command. */
  readonly startCommand: readonly string[]; // added
}
function isCurrentDockerBuilder(state: DockerBuilderContainerState): boolean;
function createDockerBuilderContainer(daemon: DockerDaemonClient, agentId: AgentId): Promise<DockerBuilderCreation>;
function inspectDockerBuilderContainer(daemon: DockerDaemonClient, id: ContainerId): Promise<DockerBuilderContainerState | null>;

// docker-builder-provisioner.ts
/** Private. Returns `null` when an outdated Docker builder held the name and is now removed. */
function adoptUnrecordedDockerBuilder(daemon: DockerDaemonClient, deps: DockerBuilderProvisionerDependencies): Promise<ContainerId | null>;
```

**Flow:**

```text
buildx inspects the Docker builder, or the agent lists containers
└─► DockerBuilderProvisioner.provision() (modified)
    ├─► inspectDockerBuilderContainer(daemon, recorded ID) → DockerBuilderContainerState | null (modified)
    │   └─▷ [Docker daemon] GET /containers/{id}/json → image, security options, entrypoint, command, running
    ├─► isCurrentDockerBuilder(state) → boolean (new)
    ├─► removeDockerBuilderContainer(daemon, outdated ID)
    │   └─▷ [Docker daemon] DELETE /containers/{id}
    ├─► createDockerBuilderContainer(daemon, agentId) → created | name-conflict (modified)
    │   ├─► dockerBuilderStartScript() → start script text (new)
    │   └─▷ [Docker daemon] POST /containers/create (start command, unchanged security options) → Id
    ├─► adoptUnrecordedDockerBuilder(daemon, deps) → ContainerId | null (modified)
    │   ├─► findDockerBuilderContainerByName(daemon, agentId) → ContainerId | null
    │   ├─► isCurrentDockerBuilder(state) → boolean (new)
    │   └─► removeDockerBuilderContainer(daemon, outdated ID)
    └─► startDockerBuilderContainer(daemon, id)
        └─▷ [Docker daemon] POST /containers/{id}/start
```

```text
Docker builder container starts
└─► start script (new)
    ├─► serve script, once per connection to 127.0.0.1:39514 (new)
    └─▷ [BuildKit] rootlesskit buildkitd (configuration with the mirror for docker.io and every listed host)
```

1. `isCurrentDockerBuilder`: the image, the security options, and the start command must all equal what the plugin creates today. Any other recorded Docker builder is removed and created again.
2. `adoptUnrecordedDockerBuilder`: runs after a name conflict. `findDockerBuilderContainerByName` stays unchanged and finds only a container with the agent's owner label, the pinned image, and the expected security options. Of those, one with the current start command is adopted; one with another start command is outdated and removed, so that `provision` creates it once more. Any other container, also a Docker builder from an older image, is left alone and fails with today's "name is held" error.
3. start script: reaches the container as text in its command, `sh -c "<start script>"`, sent with `POST /containers/create`; there is no mount, file copy, or custom image. At every container start it deletes unfinished image copies, writes each of `SCRIPTS` to a file under `$HOME/docker-image-mirror`, writes BuildKit's configuration from the kept host list, starts the mirror in a loop that restarts it, marks the scripts as ready, and becomes BuildKit. Commands from the plugin wait for the ready mark.
4. serve script: answers `GET` and `HEAD` for `/v2/`, manifests, and blobs; 405 for other methods; 404 for anything it does not have. A request by tag asks the plugin through the channel for `<host from ns, or docker.io>/<path>:<tag>`; a request by digest is answered from existing image copies only. Without an open channel, or after 630 seconds, it answers 404. The plugin gives up a copy after 600 seconds; the 30 seconds more let its answer arrive first.
5. channel script and store script: the protocols are listed under Constraints. An image copy is extracted to a temporary directory and renamed to its image ID only when `oci-layout` and `index.json` exist, so a partial copy is never served.
6. list-hosts script and remove-copies script: the first adds missing hosts to the host list and prints `restart` when BuildKit's configuration lacks one, otherwise `configured`; the second deletes every image copy not named in its arguments and prints `removed`.

**Test scenarios:**

`docker-builder-container.test.ts`
- the Docker builder container is created as rootless BuildKit behind its Docker image mirror with only seccomp and apparmor unconfined widened
- inspecting a Docker builder container reports its image, security options, start command, and whether it runs

`docker-builder-provisioner.test.ts`
- a recorded Docker builder that starts BuildKit without the Docker image mirror is replaced by one that starts the mirror
- an unrecorded Docker builder that starts BuildKit without the Docker image mirror is replaced by one that starts the mirror
- an unrecorded Docker builder with the current start command is adopted, recorded, and started

**Constraints:**
- Take the content of the shell files from the template strings in `git show c043890:plans/2026-12-24-local-images-as-build-bases/tasks/03-start-with-docker-image-mirror.md`. Those scripts were run against real BuildKit on both daemon image stores. Change only what the move to files needs: undo the TypeScript escapes (every `\\` becomes `\`, for example `\\r` becomes `\r`, `\${` becomes `${`) and replace the TypeScript substitutions with the shell variables below. The TypeScript functions there have older names: `startWithDockerImageMirror` is now `dockerBuilderStartScript`, `mirrorChannelCommand` is `openMirrorChannel`, `storeCopyCommand` is `storeImageCopy`, `removeOtherCopiesCommand` is `keepOnlyImageCopies`, and `listDockerRegistryHostsCommand` is `addDockerRegistryHosts`.
- Ship the scripts as `docs/adr/0011-ship-container-scripts-in-the-plugin-bundle.md` decides.
- The shell files contain no placeholders for TypeScript to fill in. They read `MIRROR_DIRECTORY`, `RUN_DIRECTORY`, `MIRROR_HOST`, and `MIRROR_PORT` from the environment. `docker-image-mirror-scripts.ts` defines the four values once and exports them at the top of the start script and of each `DockerBuilderCommand`.
- `start.sh` itself names the BuildKit command, `rootlesskit buildkitd --oci-worker-no-process-sandbox`.
- `dist/` still contains only `index.server.ts` and `paseo-plugin.json`; `scripts/build.mjs` needs no change.
- Channel protocol, one line each: the script prints `open`, then `<request number> <image name>`; the plugin answers `<request number> ready <copy name>` or `<request number> not found`.
- Store protocol: the script prints `stored` when the copy exists. Otherwise it prints `send`, reads an image archive from stdin, and prints `stored`.
- Host list, configuration, scripts, and image copies live under `$HOME/docker-image-mirror` and survive a restart. Pipes and the ready mark live under `/dev/shm`, which is empty at every start.
- Hosts reach the configuration only as `DockerRegistryHost` values.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`. Then `pnpm build`: `dist/index.server.ts` contains the text of `serve.sh` and no import of a `.sh` file. Also start a throwaway container of the pinned image with the start command: `/v2/` on port 39514 answers 200, an unknown manifest answers 404, and `buildctl debug workers` lists one worker. Remove the container afterwards.

**Commit:** `feat: start Docker builders with a Docker image mirror (#52)`
