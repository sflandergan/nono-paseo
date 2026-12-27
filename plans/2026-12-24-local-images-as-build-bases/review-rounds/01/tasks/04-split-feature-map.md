# Task 04: Split and shorten the feature map

**Objective:** Two short feature maps cover Docker access and the Docker builder, and name packages and main entry points instead of every file.

**Depends on:** None

**Files:**
- Create: `docs/features/docker-builder.md` — the Docker builder and local images as build bases
- Modify: `docs/features/docker-access.md` — everything else about Docker access
- Modify: `docs/features/index.md` — lists both maps
- Modify: `README.md` — links the limits at their new place

**Declarations:** None

**Flow:**

1. `docker-builder.md`: starts with two or three sentences on what the Docker builder does, that this plugin owns it, and that agents reach it through the Docker daemon proxy, with a link to `docker-access.md`. Move the sections "Docker builder (buildx)" and "Local images as build bases" with its limits there. Keep the heading "Local images as build bases".
2. `docker-builder.md`, decisions: move ADRs 0004, 0006, 0010, and 0011, the behavior when provisioning fails, and the idle time with its override. State the fallback after a failed `docker buildx create` once; today the map has it twice.
3. `docker-builder.md`, entry points: `src/runtime-security/docker-access/docker-builder/` with `docker-builders.ts` as the place to start, `provision-docker-builder-on-request.ts` as the trigger, and `src/docker/docker-image-mirror/` for the scripts that run in the container.
4. `docker-access.md`: keeps the proxy, the Docker request policy, the agent's Docker objects, Docker workspace mounts, the Docker client configuration, and all other decisions, including ADRs 0003, 0007, and 0008. Add one sentence that links to `docker-builder.md`.
5. `docker-access.md`, entry points: keep `src/index.server.ts`, `docker-access.ts`, `agent-launch-docker-access.ts`, `agent-docker-objects.ts`, `docker-client-configuration.ts`, and the directories `docker-daemon-proxy/`, `request-policy/`, and `docker-workspace-mounts/`. Remove the other single-file entries, also those older than this branch.
6. `index.md` and `README.md`: add a row for `docker-builder.md` and shorten the Docker access row to what stays in that map. Point the README link to `docs/features/docker-builder.md#local-images-as-build-bases`.

**Test scenarios:** None

**Constraints:**
- Follow `.agents/skills/feature-documentation/SKILL.md`; do not change the skill.
- Lose no limit and no decision in the move, and state each in one map only.
- Do not change the spec, the implementation plan, or the ADRs.

**Verify:** every listed path and linked file exists, and `grep -rn "docker-access.md#local-images-as-build-bases" README.md docs` finds nothing. Documentation-only changes need no other checks.

**Commit:** `docs: split the Docker builder from the Docker access map (#52)`
