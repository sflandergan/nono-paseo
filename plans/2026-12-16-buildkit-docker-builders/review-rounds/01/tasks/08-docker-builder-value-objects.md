# Task 08 — Docker builder value objects

**Objective:** Image references and the buildx directory path cross exported signatures as
branded value objects, not plain strings.

**Finding:** F6 (PR thread 4987377335: "Shouldn't we have a type for image references following
our DDD value object approach?").

## Context

`docs/CODING_GUIDELINES.md`, "Domain language and structure": model validated values as branded
types created only by a validating constructor at the boundary that owns the input, following
`src/runtime-security/profile-application/directory-path.ts`. Exported signatures never pass an
identifier, path, or other validated value as a plain `string`. The existing identifiers in
`src/runtime-security/docker-access/docker-object-id.ts` (`parseContainerId`) show the
`parseX(value: unknown): X | null` style.

Current plain strings:

- `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`:
  `DockerBuilderContainerState.image: string`, read from `Config.Image`. After task 02, the
  container module also reads image and labels when looking a builder up by name.
- `src/runtime-security/docker-access/docker-builder/docker-builder-image.ts`:
  `DOCKER_BUILDER_IMAGE` (`moby/buildkit@sha256:…`) is a template string, and
  `DOCKER_BUILDER_IMAGE_REPOSITORY` and `DOCKER_BUILDER_IMAGE_DIGEST` are module-local in
  practice.
- `src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts`:
  `buildxDirectoryFor(paseoHome, agentId): string`. The directory may not exist yet, so
  `DirectoryPath`, which requires an existing directory, does not fit.

## Files

- Create: `src/runtime-security/docker-access/docker-image-reference.ts`
- Modify: `docker-builder/docker-builder-image.ts`, `docker-builder/docker-builder-container.ts`,
  `docker-builder/docker-builder-provisioner.ts`, `docker-builder/buildx-builder-definition.ts`,
  and `agent-docker-objects-removal.ts` (all under `src/runtime-security/docker-access/`)
- Test: `test/runtime-security/docker-access/docker-image-reference.test.ts` (new), plus the
  existing `docker-builder/*.test.ts`, `docker-access.test.ts`, and `plugin-entrypoint.test.ts`

## Steps

- [ ] **Failing tests** in `docker-image-reference.test.ts`:
  - `"an image reference is a non-empty string without whitespace or control characters"`:
    - `parseDockerImageReference("moby/buildkit@sha256:" + "0".repeat(64))` returns the string.
    - `""`, `"a b"`, `"a\n"`, and `42` return `null`.
  - Run with `node --test` and expect it to fail, because the module is missing.

- [ ] **Create the value object** in `docker-image-reference.ts`:
  - Header comment: "The Docker image reference value object: a reference as the daemon reports
    or accepts it."
  - Define `DockerImageReference = string & { readonly [brand]: "DockerImageReference" }` and
    `parseDockerImageReference(value: unknown): DockerImageReference | null`.
  - Validate a non-empty string with no whitespace or control characters. Exact Docker reference
    grammar is not needed: the daemon is the authority, and the reference is only compared and
    forwarded.

- [ ] **Use it for the pinned image.** In `docker-builder-image.ts`, build `DOCKER_BUILDER_IMAGE`
  through `parseDockerImageReference` and fail fast if the result is `null`, for example with a
  module-level check that throws. Type it as `DockerImageReference`. Keep the repository and
  digest constants unexported unless a test needs them.

- [ ] **Use it for inspected containers.** In `docker-builder-container.ts`:
  - Type `DockerBuilderContainerState.image` as `DockerImageReference`.
  - `readState` parses `Config.Image` with `parseDockerImageReference`; an invalid value makes the
    answer unreadable, as missing fields already do.
  - Apply the same parse to the by-name lookup added in task 02.

- [ ] **Brand the buildx directory location.** In `buildx-builder-definition.ts`, add
  `BuildxDirectoryPath = string & { readonly [brand]: "BuildxDirectoryPath" }`. Document it as the
  agent's buildx directory location under the Paseo home, which may not exist yet, and created
  only by `buildxDirectoryFor`. Make `buildxDirectoryFor` return it.
  `BuildxBuilderDefinition.directory` stays a `DirectoryPath` (resolved after creation).

- [ ] **Update callers and tests**, then confirm no exported signature in `docker-builder/`
  returns or accepts a plain `string` path or image. Check with
  `grep -n "): string\|: string;" src/runtime-security/docker-access/docker-builder/*.ts`, and
  justify any remaining hit as protocol text or a message.

- [ ] **Verify (full gate, last code task of the round):** `pnpm run typecheck`, `pnpm test`,
  `pnpm run format:check`, `pnpm build`, and `pnpm test:integration`. Report any unavailable
  command with its exact command and exit code.

- [ ] **Commit:** `Model Docker image references and the buildx directory location as value objects`
