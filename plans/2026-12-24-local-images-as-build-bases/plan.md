# Local Images as Build Bases Implementation Plan

**Goal:** A buildx build in an agent's Docker builder can be `FROM` any image in the host's Docker
daemon, under any name and without a registry. Build results already reach that daemon and still do: the
buildx client loads them there by default (`default-load=true`), not the Docker builder itself.

**Approach:** Each Docker builder starts a read-only Docker image mirror that BuildKit asks before a
registry. The mirror asks the plugin over an exec the plugin opened. The plugin looks the name up in the
daemon and copies the image into the Docker builder when it has no copy yet.

## File tree

```text
package.json (modified)

src/
├─ shell-script.d.ts (new)
└─ docker/docker-image-mirror/
   ├─ start.sh (new)
   ├─ serve.sh (new)
   ├─ channel.sh (new)
   ├─ store.sh (new)
   ├─ remove-copies.sh (new)
   └─ list-hosts.sh (new)

src/runtime-security/docker-access/
├─ docker-image-id.ts (new)
├─ docker-image-name.ts (new)
├─ docker-image-lookup.ts (new)
├─ docker-raw-stream.ts (new)
├─ text-lines.ts (new)
├─ docker-builder/
│  ├─ docker-builder-container.ts (modified)
│  ├─ docker-builder-exec.ts (new)
│  ├─ docker-builder-idle-watchdog.ts (modified)
│  ├─ docker-builder-provisioner.ts (modified)
│  ├─ docker-builders.ts (modified)
│  ├─ docker-image-copy.ts (new)
│  ├─ docker-image-mirror.ts (new)
│  ├─ docker-image-mirror-channel.ts (new)
│  └─ docker-image-mirror-scripts.ts (new)
└─ docker-daemon-proxy/
   └─ provision-docker-builder-on-request.ts (modified)

test/runtime-security/docker-access/
├─ fake-docker-daemon.ts (modified)
├─ fake-docker-image-mirror.ts (new)
├─ docker-image-lookup.test.ts (new)
├─ docker-image-name.test.ts (new)
├─ docker-raw-stream.test.ts (new)
├─ text-lines.test.ts (new)
├─ docker-builder/
│  ├─ docker-builder-container.test.ts (modified)
│  ├─ docker-builder-provisioner.test.ts (modified)
│  ├─ docker-builders.test.ts (modified)
│  ├─ docker-image-copy.test.ts (new)
│  └─ docker-image-mirror.test.ts (new)
└─ docker-daemon-proxy/
   ├─ docker-builder-proxy.test.ts (modified)
   └─ proxy-test-support.ts (modified)

test/integration/
├─ profile-application.test.ts (modified)
└─ scenarios/
   └─ docker-local-build-bases.ts (new)

docs/
├─ ARCHITECTURE.md (modified)
├─ TESTING.md (modified)
└─ features/
   └─ docker-access.md (modified)

README.md (modified)
```

## Call flow

The mirror's scripts are shell files in `src/docker/docker-image-mirror/`.
`docker-image-mirror-scripts.ts` imports them as text, and the build bundles that text into the plugin.
They enter the container as part of its command, `sh -c "<start script>"`, in the request that creates it. There is no mount, file copy, or
custom image:

```text
Docker builder is created
└─► createDockerBuilderContainer (modified) ─▷ [Docker daemon]
    └─► dockerBuilderStartScript (new)
```

Each time the container starts, the start script writes the other scripts to files and starts the mirror
and BuildKit:

```text
Docker builder container starts
└─► start script (new) ─▷ [BuildKit]
    └─► serve script (new)
```

Before a build, the plugin makes sure that the Docker builder and its mirror are ready:

```text
GET /containers/{name}/json (buildx inspects the Docker builder)
└─► provisionDockerBuilderOnInspectOrList (modified)
    └─► AgentDockerBuilder.ensureReadyForBuild (new)
        ├─► DockerBuilderProvisioner.provision (modified)
        │   ├─► inspectDockerBuilderContainer (modified) ─▷ [Docker daemon]
        │   ├─► isCurrentDockerBuilder (new)
        │   ├─► removeDockerBuilderContainer ─▷ [Docker daemon]
        │   ├─► createDockerBuilderContainer (modified) ─▷ [Docker daemon]
        │   ├─► findDockerBuilderContainerByName ─▷ [Docker daemon]
        │   └─► startDockerBuilderContainer ─▷ [Docker daemon]
        └─► DockerImageMirror.ensureReady (new)
            ├─► lookUpDockerImageIds (new) ─▷ [Docker daemon]
            ├─► runInDockerBuilder (new) ─▷ [Docker builder]
            ├─► DockerBuilderIdleWatchdog.hasOpenConnection (new)
            ├─► restartDockerBuilderContainer (new) ─▷ [Docker daemon]
            └─► openDockerImageMirrorChannel (new)
                └─► openDockerBuilderExec (new) ─▷ [Docker builder]
```

During the build, BuildKit asks the mirror for each base. These scripts run inside the Docker builder.
They never talk to the daemon; the channel script only passes the request to the plugin:

```text
FROM app:dev (BuildKit asks the Docker image mirror)
└─► serve script (new)
    └─► channel script (new) ─▷ [Docker image mirror channel]
```

The plugin, on the host, reads the request from the channel. Only the plugin talks to the daemon:

```text
Request on the Docker image mirror channel
└─► answerDockerImageRequests (new)
    └─► provideDockerImage (new)
        ├─► lookUpDockerImageId (new) ─▷ [Docker daemon]
        └─► copyDockerImage (new) ─▷ [Docker daemon]
            └─► openDockerBuilderExec (new) ─▷ [Docker builder]
```

The channel closes in three cases. After `closeChannel` the next build opens it again; `shutDown` is
final:

```text
Docker builder idle for 15 minutes
└─► stopDockerBuilder (modified)
    ├─► DockerImageMirror.closeChannel (new)
    └─► stopDockerBuilderContainer ─▷ [Docker daemon]
```

```text
Agent archived
└─► DockerBuilders.forgetAgent (modified)
    └─► DockerImageMirror.shutDown (new)
```

```text
Plugin closes
└─► DockerBuilders.close (modified)
    └─► DockerImageMirror.shutDown (new)
```

## Decisions beyond the spec

- **Unrecorded outdated Docker builders are replaced only when they use the pinned image.** One from an
  older image still fails with the "name is held" error, as today.
- **A build may be interrupted in one narrow case.** If a second build needs a restart for a new Docker
  registry host in the few milliseconds between the first build's inspect and its exec connection, the
  first build can fail. Closing that gap would need a lock on exec connections.
- **The host list only grows.** A host stays listed after its last image is gone, because removing it
  would need another restart and the mirror's 404 already sends BuildKit to the registry.
- **Images are exported by image ID, not by name.** By name, a tag that moves during the export could
  store the new image under the old ID.
- **The steps before a build fail separately.** A failed image list, restart, or removal logs a
  warning, and the channel is still opened, so images on already listed hosts keep working.
- **The scripts travel in the start command, not in a custom image or a mounted file.** A custom image
  would have to be published for each architecture and rebuilt with every BuildKit update. A mounted
  file must exist where the daemon runs, and ADR 0004 excludes host mounts. If the mirror needs more
  than these six scripts or a real HTTP server, move to a custom image.
- **The scripts are imported with `with { type: "text" }`.** esbuild and TypeScript support this in the
  pinned versions. Node runs it only with `--experimental-import-text`, so `pnpm test` sets that flag.
  The built plugin contains the text and needs no flag.
- **The mirror listens on port 39514**, a fixed port in the Docker builder's own network namespace.
- **The serve script waits 630 seconds for an answer**, slightly longer than the plugin's limit of 10
  minutes for a copy, so the plugin's answer always comes first.
- **Text from the Docker builder has length limits:** 512 characters for an image name and 1,024 for a
  line. Longer names are answered `not found`; longer lines are ignored.

## Global constraints

- No new dependency and no other Docker builder image: the mirror uses the pinned image's own busybox
  `sh` and `nc`.
- The mirror listens only on the container's loopback address.
- Everything the plugin runs in the Docker builder runs as its default user (uid 1000). Nothing runs as
  root, and Docker's archive API is not used.
- The container's security options, mounts, capabilities, and network stay unchanged.
- The plugin waits at most 5 seconds for the Docker image mirror channel, and at most 10 seconds for all
  steps between provisioning and opening it. An image copy is abandoned after 10 minutes.
- Everything read from the Docker builder is untrusted.
- The plugin keeps no record of images, and the format of the saved Docker objects file is unchanged.
- Commits carry no `Co-Authored-By` line.

## Domain model

| Glossary term | Modules and types |
|---|---|
| Docker image mirror | `docker-builder/docker-image-mirror.ts` (`DockerImageMirror`), `docker-image-mirror-scripts.ts` |
| Docker image mirror channel | `docker-builder/docker-image-mirror-channel.ts` (`DockerImageMirrorChannel`, `DockerImageRequest`) |
| Docker registry host | `DockerRegistryHost` in `docker-image-name.ts` |
| Docker builder | `docker-builder-container.ts`, `docker-builder-exec.ts` (`DockerBuilderExec`), `docker-builder-provisioner.ts`, `docker-builders.ts` |

- **New value objects:** `DockerImageName`, `DockerImageId`, `DockerRegistryHost`.
- Image name and image ID are Docker's own terms, and an image copy is described in the spec, so none of
  them needs a glossary entry.
- **Reused:** `AgentId`, `ContainerId`, `ExecId`.
- **Infrastructure, named after its job:** `text-lines.ts`, `docker-raw-stream.ts`,
  `docker-image-lookup.ts`, `docker-image-copy.ts`.

## Docs used

- [spec.md](spec.md) and [ADR 0010](../../docs/adr/0010-local-build-bases-through-docker-image-mirror.md),
  with ADRs 0003, 0004, and 0006
- `docs/ARCHITECTURE.md`, `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, `docs/LOGGING.md` (empty)
- `docs/features/docker-access.md` and the
  [Runtime Security glossary](../../docs/contexts/runtime-security/CONTEXT.md)

## Verification baseline

1. After every task: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`.
2. After Task 05: `pnpm build`, then `pnpm test:integration`.

## Tasks

Run the tasks in order.

| Done | Task | Objective | File |
|---|---|---|---|
| [ ] | 01 Look up images in the daemon | Image names have one full form, and the plugin can ask the daemon which image a name points to | [tasks/01-look-up-daemon-images.md](tasks/01-look-up-daemon-images.md) |
| [ ] | 02 Start Docker builders with a Docker image mirror | Every Docker builder runs the mirror before BuildKit, and outdated ones are replaced | [tasks/02-start-with-docker-image-mirror.md](tasks/02-start-with-docker-image-mirror.md) |
| [ ] | 03 Copy images into a Docker builder | The plugin can run commands in a Docker builder and store a complete image copy there | [tasks/03-copy-images-into-docker-builder.md](tasks/03-copy-images-into-docker-builder.md) |
| [ ] | 04 Serve daemon images as build bases | The mirror is ready before each build and its requests are answered from the daemon | [tasks/04-serve-images-as-build-bases.md](tasks/04-serve-images-as-build-bases.md) |
| [ ] | 05 Prove and document build bases | Real buildx builds prove the behavior, and the docs state it with its limits | [tasks/05-prove-and-document-build-bases.md](tasks/05-prove-and-document-build-bases.md) |
