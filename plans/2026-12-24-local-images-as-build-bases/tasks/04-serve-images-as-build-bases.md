# Task 04: Serve daemon images as build bases

**Objective:** Before buildx connects, the Docker image mirror is prepared and its channel is open, and its requests are answered with images from the daemon.

**Depends on:** Task 01 (names and lookup), Task 02 (mirror commands), Task 03 (exec and copy)

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts` — opens the channel, reads requests, and writes answers
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts` — prepares one agent's mirror and provides the images it asks for
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builders.ts` — owns one mirror per agent and closes it
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts` — restarts the container
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts` — tells whether an exec connection is open
- Modify: `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts` — prepares the mirror on the inspect
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts` — restarts containers
- Modify: `test/runtime-security/docker-access/docker-daemon-proxy/proxy-test-support.ts` — its Docker builder can prepare for a build
- Test: `test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builders.test.ts`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`

**Declarations:**

```ts
// docker-image-mirror-channel.ts
interface DockerImageMirrorChannel { isOpen(): boolean; close(): void }
interface DockerImageRequest { readonly number: string; readonly name: DockerImageName | null }
/** Returns the image's ID once the mirror can serve it, or `null`. Never rejects. */
type DockerImageProvider = (name: DockerImageName) => Promise<DockerImageId | null>;
function openDockerImageMirrorChannel(
  daemon: DockerDaemonClient, containerId: ContainerId, provideImage: DockerImageProvider,
): Promise<DockerImageMirrorChannel>;
function parseDockerImageRequest(line: string): DockerImageRequest | null;
/** Private. */
function answerDockerImageRequests(exec: DockerBuilderExec, provideImage: DockerImageProvider): Promise<void>;

// docker-image-mirror.ts
interface DockerImageMirror {
  /** Concurrent calls share one preparation. Never rejects. */
  prepare(containerId: ContainerId): Promise<void>;
  closeChannel(): void;
  /** Later preparations do nothing. */
  close(): void;
}
interface DockerImageMirrorDependencies {
  readonly agentId: AgentId;
  readonly daemon: () => Promise<DockerDaemonClient>;
  readonly hasOpenConnection: () => boolean;
  readonly logger: PluginLogger;
}
function createDockerImageMirror(deps: DockerImageMirrorDependencies): DockerImageMirror;
/** Private steps of the mirror. */
function listDockerRegistryHosts(containerId: ContainerId, names: readonly DockerImageName[]): Promise<void>;
function removeOutdatedCopies(containerId: ContainerId, ids: readonly DockerImageId[]): Promise<void>;
function provideDockerImage(containerId: ContainerId, name: DockerImageName): Promise<DockerImageId | null>;

// existing modules
interface AgentDockerBuilder { prepareForBuild(): Promise<void> } // added; rejects only when provisioning does
interface DockerBuilderIdleWatchdog { hasOpenConnection(agentId: AgentId): boolean } // added
function restartDockerBuilderContainer(daemon: DockerDaemonClient, id: ContainerId): Promise<void>;

// from Task 01
function lookUpDockerImageId(daemon: DockerDaemonClient, name: DockerImageName): Promise<DockerImageId | null>;
function lookUpDockerImageIds(daemon: DockerDaemonClient): Promise<ReadonlyMap<DockerImageName, DockerImageId>>;
function dockerRegistryHostOf(name: DockerImageName): DockerRegistryHost;
// from Task 02
function mirrorChannelCommand(): readonly string[];
function removeOtherCopiesCommand(ids: readonly DockerImageId[]): readonly string[];
function listDockerRegistryHostsCommand(hosts: readonly DockerRegistryHost[]): readonly string[];
// from Task 03
function openDockerBuilderExec(
  daemon: DockerDaemonClient, containerId: ContainerId, command: readonly string[], signal: AbortSignal,
): Promise<DockerBuilderExec>;
function runInDockerBuilder(
  daemon: DockerDaemonClient, containerId: ContainerId, command: readonly string[], signal: AbortSignal,
): Promise<string>;
function copyDockerImage(
  daemon: DockerDaemonClient, containerId: ContainerId, id: DockerImageId, signal: AbortSignal,
): Promise<void>;
```

**Flow:**

```text
GET /containers/{name}/json (buildx inspects the Docker builder)
└─► provisionDockerBuilderOnInspectOrList(matched, context) → ProxyErrorReply | null (modified)
    └─► AgentDockerBuilder.prepareForBuild() (new)
        ├─► DockerBuilderProvisioner.provision()
        └─► DockerImageMirror.prepare(containerId) (new)
            ├─► lookUpDockerImageIds(daemon) → image ID by name
            ├─► listDockerRegistryHosts(containerId, names) (new)
            │   ├─► runInDockerBuilder(daemon, containerId, list-hosts command, 5 s) → "configured" | "restart"
            │   ├─► DockerBuilderIdleWatchdog.hasOpenConnection(agentId) → boolean (new)
            │   ├─► DockerImageMirror.closeChannel() (new)
            │   └─► restartDockerBuilderContainer(daemon, containerId) (new)
            │       └─▷ [Docker daemon] POST /containers/{id}/restart
            ├─► removeOutdatedCopies(containerId, image IDs) (new)
            │   ├─► DockerBuilderIdleWatchdog.hasOpenConnection(agentId) → boolean (new)
            │   └─► runInDockerBuilder(daemon, containerId, remove-copies command, 5 s) → "removed"
            └─► openDockerImageMirrorChannel(daemon, containerId, provideDockerImage) → DockerImageMirrorChannel (new)
                └─► openDockerBuilderExec(daemon, containerId, channel command, 5 s) → DockerBuilderExec
```

```text
Request line from the Docker image mirror
└─► answerDockerImageRequests(exec, provideDockerImage) (new)
    ├─► parseDockerImageRequest(line) → DockerImageRequest | null (new)
    └─► provideDockerImage(containerId, name) → DockerImageId | null (new)
        ├─► lookUpDockerImageId(daemon, name) → DockerImageId | null
        └─► copyDockerImage(daemon, containerId, id, 10 min)
```

```text
Docker builder idle, agent archived, or plugin closes
├─► stopDockerBuilder(agentId) (modified)
│   └─► DockerImageMirror.closeChannel() (new)
├─► DockerBuilders.forgetAgent(agentId) (modified)
│   └─► DockerImageMirror.close() (new)
└─► DockerBuilders.close() (modified)
    └─► DockerImageMirror.close() (new)
```

1. `provisionDockerBuilderOnInspectOrList`: only the inspect prepares the mirror; a container list still only provisions. The inspect is answered after the preparation.
2. `DockerImageMirror.prepare`: a failed step logs a warning naming the agent, the step, and the reason. Without the image list, hosts and copies are left as they are, and the channel is opened in every case. An open channel is reused; a closed one is opened again.
3. `listDockerRegistryHosts`: passes the distinct hosts of all names except `docker.io`, and runs no command when there are none. On `restart` it restarts at once, or, while an exec connection is open, leaves the Docker builder alone and logs that a build is running; the next inspect tries again.
4. `removeOutdatedCopies`: keeps the copies of images that have a name in the daemon. It does nothing while an exec connection is open, or when neither the container nor the image IDs changed since the last removal that succeeded.
5. `answerDockerImageRequests`: a line that is not `<1 to 10 digits> <text>` is ignored; an invalid image name is answered `not found`. Requests are answered independently, so a slow copy never delays another answer.
6. `provideDockerImage`: serves the image the name points to at the time of the request; concurrent requests for one image ID in one container share one copy. A name the daemon does not have is answered `not found` without a warning. A failed copy logs the image name and reason, is answered `not found`, and is tried again on the next request.

**Test scenarios:**

`docker-image-mirror.test.ts`
- an image app:dev in the daemon is copied and served
- an image name the daemon does not have is answered as not found without copying anything
- an app:dev that was rebuilt since the last build is served as its new image
- two builds that need app:dev at the same time share one copy
- an image that cannot be copied is answered as not found, logged, and copied for the next request
- malformed and overlong requests do not stop the mirror from serving app:dev
- a slow copy of app:dev does not delay the answer for tool:1
- a second build reuses the open Docker image mirror channel
- a build after the Docker image mirror channel dropped opens a new one
- a mirror that does not answer for 5 seconds is given up with a warning
- the first image on ghcr.io restarts the Docker builder once and is then served
- images on docker.io alone do not restart the Docker builder
- the restart for ghcr.io waits until no build is running
- the copy of an image without a name in the daemon is removed once no build is running
- a daemon that cannot list its images leaves the Docker image mirror channel open for app:dev

`docker-builders.test.ts`
- the Docker image mirror channel closes when the idle Docker builder stops and opens again for the next build
- the Docker image mirror channel closes when the agent is archived
- the Docker image mirror channel closes when the plugin closes and is not opened again
- an agent's exec connection postpones the restart for ghcr.io

`docker-builder-proxy.test.ts`
- inspecting the Docker builder makes a daemon image available as a build base before the inspect is answered
- listing containers opens no Docker image mirror channel
- a Docker image mirror channel that cannot be opened leaves the inspect of the Docker builder successful

**Constraints:**
- Parse every line from the Docker builder before using it; only a parsed `DockerImageName` reaches the daemon.
- When an agent's Docker objects are replaced on reopening, close the previous mirror before creating the new one.
- A preparation that finishes after `close` must not leave a channel open.
- `createDockerImageMirror` and `createDockerBuilders` may exceed 40 lines as closures over shared state, like the existing factories in this directory.

**Verify:** `node --test test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts test/runtime-security/docker-access/docker-builder/docker-builders.test.ts test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `feat: serve daemon images as build bases (#52)`
