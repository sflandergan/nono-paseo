# Task 07 — Feature map sections for buildx and the Docker client configuration

## Objective

Restructure `docs/features/docker-access.md` so the Docker builder (buildx) and the Docker
client configuration each have their own section, move the `DOCKER_BUILDKIT=0` fallback to the
buildx section, and describe the per-plugin warnings (Task 01) and the archive retry (Task 05).

Findings: F8, D3 (sections in the same doc; separate maps rejected by the operator). PR threads
5008126492, 5008137324.

## Files

- Modify: `docs/features/docker-access.md`

## Dependencies

Tasks 01 and 05 (the doc describes their behavior).

## Steps

- [ ] **Step 1: Read** `docs/features/docker-access.md` in full and `docs/agents/` guidance for
  feature maps (`feature-documentation` skill rules: compact, package-driven).
- [ ] **Step 2: Restructure** the bullet list under the intro into:
  - the general proxy bullets (proxy, default-deny, strict bodies, no bind mounts, references,
    agent's objects, Compose lifecycle boundary, no-socket fallback) — unchanged text;
  - `## Docker builder (buildx)`: the current BuildKit bullet, plus the fallback moved from the
    client configuration bullet: "When `docker buildx create` fails at launch, the launch keeps
    `DOCKER_BUILDKIT=0` and gets no buildx variables, so builds use the legacy builder." Move the
    matching "Non-obvious Decisions" entries about buildx provisioning and failed
    `docker buildx create` here only if that removes duplication; otherwise leave them.
  - `## Docker client configuration`: each opening of an agent with Docker access gets
    `docker-config/` beside `buildx/`, recreated read-write and named by `DOCKER_CONFIG`
    independently of buildx; the host Docker CLI's compose and buildx plugins are linked at their
    real files with read-only file grants; a plugin that cannot be linked is logged with its
    cause (not reported, the host CLI's own error, or an unresolvable path) and never refuses
    the launch; the opening saves the agent's file first, and archive removes the directory,
    keeping the agent's file when removal fails so the next plugin start retries. Keep the
    volume 404 sentence with the Compose boundary bullet, not here.
  - Keep "Main Packages and Entry Points" and "Non-obvious Decisions" as they are, adding
    `src/runtime-security/profile-application/file-path.ts` — the `FilePath` value object for
    Docker CLI plugin files — to the entry points.
- [ ] **Step 3: Verify.** `pnpm run format:check` (run `pnpm run format` first if it fails on
  this file only).
- [ ] **Step 4: Commit:** `Give buildx and the Docker client configuration their own feature map sections (#40)`
