# Task 01: Prove the Docker CLI parameters in the docker-access integration scenario

**Objective:** The `docker-access` integration scenario proves, through a real sandboxed agent turn against its Docker daemon proxy, that `docker images` (which sends `manifests=1`) succeeds, a legacy-builder `FROM scratch` build (which sends `version=1`) succeeds, and a direct `POST /build?version=2` to the proxy socket is refused with HTTP 403 and the reason `version must be one of "1"` (issue #35, original plan Task 02 Step 6 asserts automated).

**Files:**
- Modify (integration test): `test/integration/scenarios/docker-access.ts` — the only file to change. No source changes; the route policies already admit these parameters (`manifests: unrestricted` on `image-list`, `version: oneOf(["1"])` on `image-build` in `src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts`).
- Update the scenario doc comment (`docker-access.ts:22-27`) so it states the new coverage accurately.

**Dependencies:** none. Helpers already available: `runScriptedTurn`/`assertSuccess` (`test/integration/support/sandboxed-turn.ts`), `hostDockerHas` (`test/integration/support/host-docker.ts`), `WORKTREE`/`uniqueName` (`test/integration/support/fixture-worktree.ts`). This is a test-only addition proving existing behavior, so there is no failing-test stage; the unit tests for these parameters already went red-green in the original feature commits.

**Context:** The integration image carries the Docker CLI with buildx visible in the sandbox (`docs/TESTING.md`), so plain `docker build` routes through buildx to the per-agent builder and never exercises the legacy builder. `DOCKER_BUILDKIT=0` selects the classic builder, which sends `POST /build?...&version=1` (captured live in the spec, `plans/2026-12-20-docker-proxy-cli-parameters/spec.md`). `docker images` sends `manifests=1`. No scenario currently runs either command. `assertDockerRefused` requires a non-zero exit, so it does not fit the curl probe (curl exits 0 on HTTP 403 without `--fail`); assert on the output instead.

- [x] **Step 1: Add the image-listing assertion**

In `assertDockerRunSucceeds`, add a `listImages` call (`docker images`) to the same scripted turn, after `runContainer` (which pulls `alpine:3.20`). Assert success and that the output contains `alpine`.

- [x] **Step 2: Add the legacy-build and version-refusal assertions**

Add a new assertion function (named for the behavior it proves) called from `scenarioDockerAccess` on the same agent, with a unique image name (extend `AgentDockerNames` or derive locally) and cleanup of the built image in the existing `finally` block (`hostDocker(["rmi", "-f", ...])`):

- Write a `FROM scratch` Dockerfile under `${WORKTREE}` (create the directory in the turn, as `docker-builds.ts` does).
- Build it with `DOCKER_BUILDKIT=0 docker build -t <image> <directory>`; assert success and that `hostDockerHas("image", <image>)` is true afterwards.
- Probe the proxy socket directly in a turn: `curl -sS -w '\n%{http_code}\n' --unix-socket "${DOCKER_HOST#unix://}" -X POST "http://localhost/build?version=2"`. Assert the call succeeded as a shell command, the output contains `403`, and the output matches `version must be one of "1"`. (The `%{http_code}` line is printed after the reply body; match both parts of the output.)

Record which builder actually ran (quote the salient lines of the `DOCKER_BUILDKIT=0 docker build` output in your report). If the output shows the build did not take the legacy path, do not weaken the assertion silently — report it as a concern with the output evidence.

- [x] **Step 3: Format and run the unit baseline**

```bash
pnpm run format
pnpm run typecheck
pnpm test
pnpm run format:check
```

Expected: all exit 0 (733 unit tests still pass; this task changes no unit-tested code).

- [x] **Step 4: Build and run the integration suite**

```bash
pnpm build
pnpm test:integration
```

Expected: PASS with the new assertions exercised. The suite needs `pnpm build` first (`docs/TESTING.md`). It is long-running (per-test timeout 20 minutes); allow for that. If the local environment cannot run it (no Docker daemon, missing user-namespace support, no outbound pulls), report it as unavailable with the exact command, exit code, and blocker output — never substitute another run and never claim it passed.

- [x] **Step 5: Commit**

```bash
git add test/integration/scenarios/docker-access.ts
git commit -m "Prove image listing and legacy build parameters through the proxy in integration (#35)"
```

Do not add `Co-Authored-By` lines (`AGENTS.md`). Do not commit the `plans/.../review-rounds/02/` files or publish; branch publication uses the `git-publish` skill.
