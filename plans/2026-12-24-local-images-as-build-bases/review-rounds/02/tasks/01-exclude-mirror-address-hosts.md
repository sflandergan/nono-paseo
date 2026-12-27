# Task 01: Exclude the mirror's own address from mirrored hosts

**Objective:** A daemon image whose Docker registry host is the mirror's own loopback address adds no mirror host configuration, causes no restart, and never produces a duplicate TOML table in `buildkitd.toml`.

**Depends on:** None

**Files:**
- Modify: `src/runtime-security/docker-access/docker-builder/docker-image-mirror-scripts.ts` — export the mirror's own loopback address so the plugin and scripts share it
- Modify: `src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts` — omit the mirror's own address from registry hosts sent to `list-hosts.sh`
- Modify: `src/docker/docker-image-mirror/start.sh` — skip the mirror's own address in the `buildkitd.toml` host loop
- Test: `test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts` — regression for an image named on the mirror's own address

**Declarations:**

```ts
/** The Docker image mirror's own loopback address; it is not a mirrored Docker registry host. */
export const DOCKER_IMAGE_MIRROR_ADDRESS: string;

// from Round 01
function registryHostsOf(names: readonly DockerImageName[]): readonly DockerRegistryHost[];
```

**Flow:**

```text
GET /containers/{name}/json (buildx inspects the Docker builder)
└─► DockerImageMirror.ensureReady
    ├─► lookUpDockerImageIds → names
    └─► registryHostsOf(names) → hosts (modified)
        └─► listDockerRegistryHosts(containerId, names)
            └─► runInDockerBuilder(..., addDockerRegistryHosts(hosts)) ─▷ [Docker builder]
```

```text
Docker builder container starts
└─► start script (modified)
    └─► writes buildkitd.toml (modified) ─▷ [BuildKit configuration]
```

1. `docker-image-mirror-scripts.ts`: export `DOCKER_IMAGE_MIRROR_ADDRESS` from the existing `MIRROR_HOST` and `MIRROR_PORT` constants; do not duplicate the address literal in the plugin.
2. `registryHostsOf`: omit `DOCKER_IMAGE_MIRROR_ADDRESS` in addition to `docker.io`, so `listDockerRegistryHosts` never sends the mirror's own address to `list-hosts.sh` and never restarts for it.
3. `start.sh`: in the host loop that writes mirror sections, skip `$MIRROR_HOST:$MIRROR_PORT`; the single `[registry."$MIRROR_HOST:$MIRROR_PORT"] http = true` entry stays, and even an existing `hosts` file entry cannot create a second table.
4. `docker-image-mirror.test.ts`: add the regression test below. Before the fix, `ensureReady` sends the self address to `list-hosts.sh`, gets `restart`, and the fake mirror records the configured host and restart; after the fix, no mirror host is configured and no restart occurs.

**Test scenarios:**

`docker-image-mirror.test.ts`
- an image whose Docker registry host is the mirror's own address adds no mirror host configuration or restart

**Constraints:**
- The only shell file changed is `start.sh`; list-hosts and the other scripts stay unchanged.
- Changing `start.sh` changes the container start command; existing Docker builders are replaced at next provisioning and lose their build cache (ADR 0011).
- Keep the existing mirror behavior for all other registry hosts unchanged.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/docker-builder/docker-image-mirror.test.ts` — the new regression and existing scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`

**Commit:** `fix: exclude the mirror's own address from mirrored hosts (#52)`
