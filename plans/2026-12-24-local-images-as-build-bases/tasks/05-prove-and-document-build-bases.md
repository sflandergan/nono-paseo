# Task 05: Prove and document build bases

**Objective:** Real buildx builds in the integration suite prove local build bases, and the docs state the behavior with its limits.

**Depends on:** Tasks 01 to 04 (the built plugin)

**Files:**
- Create: `test/integration/scenarios/docker-local-build-bases.ts` — the scenario, on its own agent that it archives
- Test: `test/integration/profile-application.test.ts` — runs the scenario after the BuildKit scenario
- Modify: `README.md` — what a Dockerfile can be `FROM`
- Modify: `docs/ARCHITECTURE.md` — the plugin's responsibility and the trust boundary of the mirror
- Modify: `docs/TESTING.md` — the Node flag for running a single test file
- Modify: `docs/features/docker-access.md` — the capability, its limits, and the new modules

**Declarations:**

```ts
function scenarioDockerLocalBuildBases(t: TestContext, environment: Environment): Promise<void>;
```

**Flow:**

```text
pnpm test:integration
└─► scenarioDockerLocalBuildBases(t, environment) (new)
    ├─► runScriptedTurn(environment, agent, name, commands) → output and exit code per command
    │   └─▷ [sandboxed agent] docker buildx build, docker buildx prune, docker tag
    └─► hostDocker(arguments)
        └─▷ [Docker daemon] tag an image from the host, remove the scenario's images
```

1. `scenarioDockerLocalBuildBases`: the base writes a known text to a file and the derived build prints it, so each step proves which image was used. It removes its images and archives its agent also after a failure, and then reports the last 50 log lines of the Docker builder.
2. `README.md`: state that a Dockerfile can be `FROM` any image in the host's Docker daemon, and link to the limits in the feature map.
3. `docs/ARCHITECTURE.md`: add serving daemon images through the Docker image mirror to the plugin's responsibilities. State that requests from the Docker builder are untrusted, that the plugin's commands there run as its non-root user, and that build steps can read any daemon image whose name they know; link ADR 0010. Under "Source and installable artifact", state that `src/docker/` holds the shell files that run inside containers and that the build bundles them as text; link ADR 0011.
4. `docs/features/docker-access.md`: describe the mirror, the restart for a new Docker registry host and its delay while a build runs, and copies being made on first use and removed later. List the new modules, link ADRs 0010 and 0011, and state that Docker 25 or newer is needed.
5. `docs/TESTING.md`: state that running a single test file whose code imports a shell file needs `node --experimental-import-text --test <file>`, which `pnpm test` sets.
6. `docs/features/docker-access.md`: list these limits: a local copy of a public image wins over the registry even with `--pull` until `docker pull` refreshes it; an image stored for one platform is used for other platforms with a BuildKit warning; `FROM` by digest works only from an existing copy; results never loaded into the daemon are not found; images of one bake or Compose build need `contexts` or `additional_contexts`.

**Test scenarios:**

`profile-application.test.ts`, one suite step: a sandboxed agent builds images from images in the host's Docker daemon. It checks in order:
- a build from an image the agent built before uses that image
- the same build with --pull and --no-cache after a cache prune uses that image
- a build after the idle Docker builder stopped uses that image
- a build after the base was rebuilt uses the rebuilt image
- a build from the base tagged as registry.invalid/nono-paseo/app:base uses the base
- a build from an image that only the host tagged uses that image
- a build from the public image busybox:1.37 succeeds
- a build from a local name the daemon does not have fails

**Constraints:**
- `registry.invalid` never resolves, so that build can succeed only through the mirror.
- Use unique image names per run; the daemon is shared with other work on the host.
- `git show c043890:plans/2026-12-24-local-images-as-build-bases/tasks/06-prove-and-document-build-bases.md` holds a scenario that passed for the agent's own images; its check that a host image is not served is now reversed.
- The glossary, the spec, and ADRs 0010 and 0011 already state the new behavior; do not change them.

**Verify:** `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, then `pnpm build && pnpm test:integration` — all suite steps pass. Also ask the user to repeat the first two checks in a sandboxed agent on macOS with Docker Desktop; report that check as not run when nobody did.

**Commit:** `test: prove local build bases and document them (#52)`
