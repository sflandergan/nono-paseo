# Task 07 — Upgrade-proof image test

**Objective:** An automated digest upgrade of the pinned Docker builder image (Renovate or
Dependabot, planned for later) cannot fail a unit test.

**Feedback:** 4975811643.

## Context

- The pinned image lives in `src/runtime-security/docker-access/docker-builder/docker-builder-image.ts`
  as `moby/buildkit@sha256:<digest>`. No test hardcodes the real digest: they all use the
  `DOCKER_BUILDER_IMAGE` constant. The pull-list tests already prove that only the pinned image
  is pulled: `docker-builder-image.test.ts` ("an image the daemon has under another tag or digest
  does not count, and only the pinned image is pulled") and the first test of
  `docker-builder-provisioner.test.ts`. They seed decoys under another tag and under a zero
  digest, which a digest bump cannot collide with.
- The one test that couples to the shape of the reference is
  `"the Docker builder image is referenced by an immutable digest"` in
  `test/runtime-security/docker-access/docker-builder/docker-builder-image.test.ts`. It asserts
  `/^moby\/buildkit@sha256:[0-9a-f]{64}$/`, so an upgrade that keeps a tag next to the digest
  (`moby/buildkit:rootless@sha256:…`) or moves the repository would fail it even though the image
  is still pinned.

## Files

- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-image.test.ts`

## Steps

- [x] Change the regex in that test to `/@sha256:[0-9a-f]{64}$/`, so it only requires the image to
  end in an immutable digest, and keep the name (it already states the behavior).
- [x] **Verify no other test depends on the digest value:**
  `grep -rn "0d706fe3" test` prints nothing, and the decoy digest in the neighbouring tests is
  `"0".repeat(64)`.
- [x] **Run** the full gate in order: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
  `pnpm build`, `pnpm test:integration`. Report any command that is unavailable or fails with the
  exact command and exit code.
- [x] **Commit:** `Let the Docker builder image test accept any pinned digest`.
