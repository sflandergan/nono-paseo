# Task 09 — Document DOCKER_CONFIG for Docker access launches

**Objective:** The spec, plan, and ADR 0004 record that a launch with a buildx builder definition
sets `DOCKER_CONFIG` to the agent's buildx directory, and what that means for the sandboxed
Docker client.

**Finding:** F2 (medium). Operator decision D1: keep `DOCKER_CONFIG` and document it.

## Context

- Commit `9386fa3` ("Point Docker access launches at a writable per-agent Docker config
  directory") added `DOCKER_CONFIG: docker.buildx.directory` in
  `src/runtime-security/profile-application/apply-profile.ts`. Its code comment says the sandbox
  has no writable `$HOME/.docker`, so Docker's client configuration lives in the per-agent buildx
  directory that the launch already grants read-write.
- `README.md` and `docs/features/docker-access.md` mention `DOCKER_CONFIG`. These do not:
  - `plans/2026-12-16-buildkit-docker-builders/spec.md` ("Launch", step 3, around line 66, lists
    only `BUILDX_CONFIG` and `BUILDX_BUILDER`);
  - `plans/2026-12-16-buildkit-docker-builders/plan.md` (Global Constraints, the "Launch with
    Docker access gains …" bullet);
  - `docs/adr/0004-buildkit-through-per-agent-docker-builders.md`.
- Consequence to state plainly: the sandboxed Docker client no longer reads
  `~/.docker/config.json`. Registry credentials (`auths`, `credsStore`, `credHelpers`) and
  plugin locations configured there (Docker Desktop's `cliPluginsExtraDirs`) are not available
  to it. Pulls of private images from inside the sandbox, and plugins found only through that
  configuration, may fail. The directory is emptied on every launch, and host credentials are
  never copied into it. Whether `~/.docker` was readable in the sandbox before this change was
  not verified, so say "may", not "will".

## Files

- Modify: `plans/2026-12-16-buildkit-docker-builders/spec.md`
- Modify: `plans/2026-12-16-buildkit-docker-builders/plan.md`
- Modify: `docs/adr/0004-buildkit-through-per-agent-docker-builders.md`
- Check, and modify if needed: `docs/features/docker-access.md`, `README.md`

## Steps

- [ ] **Spec.** In "Launch", step 3, add `DOCKER_CONFIG=<buildx directory>` next to
  `BUILDX_CONFIG`. Explain in one sentence that the sandbox has no writable `$HOME/.docker`. Add
  the consequence above to the spec's limitations or non-goals, whichever section lists
  user-visible limits.
- [ ] **Plan.** In Global Constraints, extend the launch bullet with `DOCKER_CONFIG=<buildx
  directory>`. Add an Assumptions entry: "`DOCKER_CONFIG` (added during implementation in
  `9386fa3`, approved in review round 01)", with the reason.
- [ ] **ADR 0004.** Under Consequences, add a bullet: launches with a buildx builder definition
  point `DOCKER_CONFIG` at the per-agent buildx directory. The sandboxed client therefore does
  not see the host user's Docker client configuration, so stored registry credentials and
  plugin directories configured there are unavailable inside the sandbox. Keep the ADR's status
  and date unchanged; this records a consequence of the accepted decision.
- [ ] **Feature map and README.** Confirm that both mention the limitation in one short clause
  next to the existing `DOCKER_CONFIG` mention; add it where it is missing.
- [ ] **Verification:** documentation only; no commands required.
- [ ] **Commit:** `Document that Docker access launches use a per-agent Docker client configuration`
