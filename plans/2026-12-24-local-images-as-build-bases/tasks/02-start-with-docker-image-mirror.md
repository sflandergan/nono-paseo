# Task 02: Start Docker builders with a Docker image mirror

**Objective:** Every Docker builder runs the Docker image mirror before BuildKit, and Docker builders that start differently are replaced.

**Depends on:** Task 01 (`DockerImageId`, `DockerRegistryHost`)

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts` — the text of the shell scripts that run inside the Docker builder, and the exec commands with which the plugin runs them there
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts` — owns the start command and the check for an outdated Docker builder
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts` — replaces outdated Docker builders
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts` — containers have an entrypoint and a command
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`

**Declarations:**

```ts
// docker-image-mirror-scripts.ts
/** The shell scripts the start command writes into the Docker builder. */
const SCRIPTS: Readonly<Record<"serve" | "channel" | "store" | "remove-copies" | "list-hosts", string>>;
/** Returns the text of the shell script the container starts with. It contains all of `SCRIPTS`. */
function dockerBuilderStartScript(buildkitCommand: string): string;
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
    │   ├─► dockerBuilderStartScript(BuildKit command) → start script text (new)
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
- Start from the scripts in `git show c043890:plans/2026-12-24-local-images-as-build-bases/tasks/03-start-with-docker-image-mirror.md`. They were run against real BuildKit on both daemon image stores; this task needs no change to them. The TypeScript functions there have older names: `startWithDockerImageMirror` is now `dockerBuilderStartScript`, `mirrorChannelCommand` is `openMirrorChannel`, `storeCopyCommand` is `storeImageCopy`, `removeOtherCopiesCommand` is `keepOnlyImageCopies`, and `listDockerRegistryHostsCommand` is `addDockerRegistryHosts`.
- Channel protocol, one line each: the script prints `open`, then `<request number> <image name>`; the plugin answers `<request number> ready <copy name>` or `<request number> not found`.
- Store protocol: the script prints `stored` when the copy exists. Otherwise it prints `send`, reads an image archive from stdin, and prints `stored`.
- Host list, configuration, scripts, and image copies live under `$HOME/docker-image-mirror` and survive a restart. Pipes and the ready mark live under `/dev/shm`, which is empty at every start.
- Hosts reach the configuration only as `DockerRegistryHost` values.
- `docker-image-mirror-scripts.ts` may reach about 250 lines: the scripts share directories and file names.

**Verify:** `node --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`. Also start a throwaway container of the pinned image with the start command: `/v2/` on port 39514 answers 200, an unknown manifest answers 404, and `buildctl debug workers` lists one worker. Remove the container afterwards.

**Commit:** `feat: start Docker builders with a Docker image mirror (#52)`
