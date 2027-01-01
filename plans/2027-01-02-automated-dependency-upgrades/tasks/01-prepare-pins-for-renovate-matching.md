# Task 01: Prepare pins for Renovate matching

**Objective:** The Dockerfile and Docker builder pins are shaped so each version and its digest or
checksum can be updated as one unit, without changing any pinned version.

**Depends on:** None

**Files:**
- Modify: `test/integration/Dockerfile` — gh and OpenCode version/checksum pairs per architecture,
  the pinned Docker CLI image, and the nono version dropped from a comment
- Modify:
  `src/runtime-security/docker-access/docker-builder/docker-builder-image.ts` — comment beside the
  digest names the BuildKit version
- Test: `test/packaging/dependency-pins.test.mjs` — the new pin-shape guards

**Declarations:** None. No production types or functions change; the `src/` edit is a comment.

**Flow:**

1. `test/integration/Dockerfile` gh block: remove the shared `ARG GH_VERSION` and place the gh
   version beside each architecture's checksum in the `case` branches, so each (version, checksum)
   pair is one matchable unit. The download URL and extraction path use the pair's own version.
2. `test/integration/Dockerfile` OpenCode block: the same change — remove `ARG OPENCODE_VERSION`,
   put the OpenCode version beside each architecture's checksum, keep the two asset names unchanged.
3. `test/integration/Dockerfile` Docker CLI copies: resolve what `docker:29-cli` then points at and
   replace both `COPY --from=docker:29-cli` lines with the identical full pin
   `docker:<version>@sha256:<digest>`. Verify the resolved version's release date is at least 3
   days old before pinning; if it is not, stop and report instead of pinning a younger release.
4. `test/integration/Dockerfile` comment above the nono binary copy: drop `0.83.0` so the comment
   cannot go stale (currently "nono 0.83.0 is dynamically linked…").
5. `docker-builder-image.ts`: confirm the `v0.35.2-rootless` tag of `moby/buildkit` resolves to the
   digest already pinned (if it does not, stop and report — the spec states that it does), then
   rewrite the digest comment to name `v0.35.2-rootless` beside the digest. The digest value, the
   repository constant, and all code stay unchanged; the multi-platform-index explanation is kept.

**Test scenarios:**
- the x86_64 and arm64 gh downloads name the same gh version
- the x86_64 and arm64 OpenCode downloads name the same OpenCode version
- the Paseo package versions and the Paseo test image name the same Paseo version
- the Node.js version in the CI workflow and in the release workflow is the same

**Constraints:**
- No pinned version changes: gh, OpenCode, Paseo, nono, and BuildKit values are relocated or
  commented, never bumped; checksum values move with their versions unchanged.
- Both `COPY --from=docker:…` lines carry the identical version and digest.
- Written test-first (`docs/TESTING.md`): the gh and OpenCode scenarios fail against the current
  single-`ARG` shape and pass after steps 1–2.
- Test names state the triggering situation and outcome in domain terms, per
  `docs/TESTING.md`; tests read the real files and assert the relationships above.
- `pnpm test` already runs `test/packaging/*.test.mjs`, so no script change is needed.

**Verify:** `node --experimental-import-text --test test/packaging/dependency-pins.test.mjs` — all
scenarios pass; then the full baseline including `pnpm build && pnpm test:integration`, whose image
build proves the relocated checksums and the Docker CLI pin (`sha256sum -c` in the Dockerfile)

**Commit:** `chore: pair Dockerfile tool versions with their checksums`
