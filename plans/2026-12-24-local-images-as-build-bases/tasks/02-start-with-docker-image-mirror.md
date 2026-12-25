# Task 02: Start Docker builders with a Docker image mirror

**Objective:** Every Docker builder runs the Docker image mirror before BuildKit, and Docker builders that start differently are replaced.

**Depends on:** Task 01 (`DockerImageId`, `DockerRegistryHost`)

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts` — the mirror's shell scripts and the commands that run them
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
function startWithDockerImageMirror(buildkitCommand: string): string;
function mirrorChannelCommand(): readonly string[];
function storeCopyCommand(id: DockerImageId): readonly string[];
function removeOtherCopiesCommand(ids: readonly DockerImageId[]): readonly string[];
function listDockerRegistryHostsCommand(hosts: readonly DockerRegistryHost[]): readonly string[];
/** The image ID without `sha256:`. */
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
interface DockerBuilderProvisioner { provision(): Promise<void> }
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
2. `adoptUnrecordedDockerBuilder`: runs after a name conflict. It adopts a current container, removes an outdated one so that `provision` creates it once more, and fails with today's "name is held" error for a container that is not the agent's Docker builder.
3. start script: deletes unfinished copies, writes the scripts and BuildKit's configuration from the kept host list, starts the mirror in a loop that restarts it, marks the scripts as ready, and becomes BuildKit. Commands from the plugin wait for the ready mark.
4. serve script: answers `GET` and `HEAD` for `/v2/`, manifests, and blobs; 405 for other methods; 404 for anything it does not have. A request by tag asks the plugin through the channel for `<host from ns, or docker.io>/<path>:<tag>`; a request by digest is answered from existing copies only. Without an open channel, or after 630 seconds, it answers 404.
5. channel script and store script: the protocols are listed under Constraints. A copy is extracted to a temporary directory and renamed to its image ID only when `oci-layout` and `index.json` exist, so a partial copy is never served.
6. list-hosts script and remove-copies script: the first adds missing hosts to the host list and prints `restart` when BuildKit's configuration lacks one, otherwise `configured`; the second deletes every copy not named in its arguments and prints `removed`.

**Test scenarios:**

`docker-builder-container.test.ts`
- the Docker builder container is created as rootless BuildKit behind its Docker image mirror with only seccomp and apparmor unconfined widened
- inspecting a Docker builder container reports its image, security options, start command, and whether it runs

`docker-builder-provisioner.test.ts`
- a recorded Docker builder that starts BuildKit without the Docker image mirror is replaced by one that starts the mirror
- an unrecorded Docker builder that starts BuildKit without the Docker image mirror is replaced by one that starts the mirror
- an unrecorded Docker builder with the current start command is adopted, recorded, and started

**Constraints:**
- Start from the scripts in `git show c043890:plans/2026-12-24-local-images-as-build-bases/tasks/03-start-with-docker-image-mirror.md`. They were run against real BuildKit on both daemon image stores; this task needs no change to them.
- Channel protocol, one line each: the script prints `open`, then `<request number> <image name>`; the plugin answers `<request number> ready <copy name>` or `<request number> not found`.
- Store protocol: the script prints `stored` when the copy exists. Otherwise it prints `send`, reads an image archive from stdin, and prints `stored`.
- Host list, configuration, scripts, and copies live under `$HOME/docker-image-mirror` and survive a restart. Pipes and the ready mark live under `/dev/shm`, which is empty at every start.
- Hosts reach the configuration only as `DockerRegistryHost` values.
- `docker-image-mirror-scripts.ts` may reach about 250 lines: the scripts share directories and file names.

**Verify:** `node --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`. Also start a throwaway container of the pinned image with the start command: `/v2/` on port 39514 answers 200, an unknown manifest answers 404, and `buildctl debug workers` lists one worker. Remove the container afterwards.

**Commit:** `feat: start Docker builders with a Docker image mirror (#52)`
