# Task 01: Look up images in the daemon

**Objective:** Image names have one full form, and the plugin can ask the daemon which image a name points to.

**Depends on:** None

**Files:**
- Create: `src/runtime-security/docker-access/docker-image-id.ts` — the image ID value object
- Create: `src/runtime-security/docker-access/docker-image-name.ts` — the full image name and its Docker registry host
- Create: `src/runtime-security/docker-access/docker-image-lookup.ts` — asks the daemon which image a name points to
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts` — adds and removes named images, and lists them
- Test: `test/runtime-security/docker-access/docker-image-name.test.ts`
- Test: `test/runtime-security/docker-access/docker-image-lookup.test.ts`

**Declarations:**

```ts
// docker-image-id.ts
/** `sha256:` and 64 lower-case hex digits. */
type DockerImageId = string & { readonly [dockerImageIdBrand]: "DockerImageId" };
function parseDockerImageId(value: unknown): DockerImageId | null;

// docker-image-name.ts
/** Host, path, and tag, such as `docker.io/library/app:latest`. Two spellings of one name are equal. */
type DockerImageName = string & { readonly [dockerImageNameBrand]: "DockerImageName" };
/** Only letters, digits, dots, hyphens, and a port, so it is safe inside BuildKit's configuration. */
type DockerRegistryHost = string & { readonly [dockerRegistryHostBrand]: "DockerRegistryHost" };
const DOCKER_HUB_HOST: DockerRegistryHost; // docker.io
function parseDockerImageName(value: unknown): DockerImageName | null;
function dockerRegistryHostOf(name: DockerImageName): DockerRegistryHost;

// docker-image-lookup.ts
function lookUpDockerImageId(daemon: DockerDaemonClient, name: DockerImageName): Promise<DockerImageId | null>;
function lookUpDockerImageIds(daemon: DockerDaemonClient): Promise<ReadonlyMap<DockerImageName, DockerImageId>>;
function readDockerImageList(json: unknown): ReadonlyMap<DockerImageName, DockerImageId> | null;
```

**Flow:**

```text
Image name from the Docker builder
├─► parseDockerImageName(text) → DockerImageName | null (new)
└─► lookUpDockerImageId(daemon, name) → DockerImageId | null (new)
    └─▷ [Docker daemon] GET /images/{name}/json → Id
```

```text
Docker builder inspected
└─► lookUpDockerImageIds(daemon) → image ID by name (new)
    ├─▷ [Docker daemon] GET /images/json → Id and RepoTags of every image
    └─► readDockerImageList(json) → image ID by name | null (new)
```

1. `parseDockerImageName`: the first path component is a host only when it contains a dot, a colon, or an upper-case letter, or is `localhost`. `index.docker.io` becomes `docker.io`, a single-component Docker Hub path gets `library/`, and a missing tag becomes `latest`.
2. `parseDockerImageName`: returns `null` for a name over 512 characters, a reference by digest, or an invalid host, path, or tag.
3. `lookUpDockerImageId`: a 404 is `null`; any other answer without a valid ID throws the daemon failure.
4. `readDockerImageList`: skips rows and tags it cannot parse, such as `<none>:<none>`; returns `null` when the answer is not a list, and `lookUpDockerImageIds` then throws the daemon failure.

**Test scenarios:**

`docker-image-name.test.ts`
- the image name app resolves to docker.io/library/app:latest
- the image name app:dev resolves to docker.io/library/app:dev
- the image name me/app resolves to docker.io/me/app:latest
- the image name index.docker.io/me/app resolves to docker.io/me/app:latest
- the image name ghcr.io/me/app:dev resolves to ghcr.io/me/app:dev
- the image name localhost/app resolves to localhost/app:latest
- the image name localhost:5000/app belongs to the Docker registry host localhost:5000
- the image name evil.io"]/app:dev is refused because its host contains a quote and a bracket
- an image name whose host contains a line break is refused
- an image name given by digest is refused
- an image name of 600 characters is refused

`docker-image-lookup.test.ts`
- looking up app:dev returns the image it points to in the daemon
- looking up an image name the daemon does not have finds nothing
- a daemon that answers an image lookup with status 500 makes the lookup fail with that status
- listing the daemon's images returns every name of an image with 2 names and leaves out an image without a name

**Constraints:**
- Keep `docker-image-reference.ts` as it is: it only compares and forwards references and does not enforce their grammar.
- Define the host rules once, in `docker-image-name.ts`. Task 02 writes hosts into BuildKit's configuration without further escaping, so the refused hosts above protect that file.

**Verify:** `node --test test/runtime-security/docker-access/docker-image-name.test.ts test/runtime-security/docker-access/docker-image-lookup.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `feat: look up images in the Docker daemon (#52)`
