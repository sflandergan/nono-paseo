# Task 03: Make the architecture doc easier to read

**Objective:** A reader finds each nono-paseo duty at a glance and understands the opening order.

**Depends on:** None

**Files:**
- Modify: `docs/ARCHITECTURE.md` — "Ownership" and "Hook boundary"

**Declarations:** None

**Flow:**

1. "Ownership": split the **nono-paseo** entry into four sub-bullets, each with a bold label:
   - **Openings and grants:** selecting the openings of supported providers; the workspace scope, the
     OpenCode runtime directory, git access for linked worktrees (git common directory read-write),
     and read-only access to the GitHub CLI configuration directory.
   - **Prerequisites and profile:** checking prerequisites, including that the official OpenCode pack
     is installed; writing the OpenCode Playwright profile on macOS.
   - **Docker daemon proxy and mounts:** running the per-agent Docker daemon proxy and its Docker
     request policy; determining and serving each agent's Docker workspace mounts.
   - **Docker builder:** creating, starting, idling, and removing each agent's Docker builder;
     writing its buildx builder definition; preparing the agent's Docker client configuration
     directory; serving the host Docker daemon's images as build bases through the Docker image
     mirror.
2. "Hook boundary": describe the two hooks as bullets. `agent.open.before` checks that the official
   OpenCode pack exists and prepares the profile, then opens Docker access, then applies the
   profile. `agent.archive.after` handles Docker access. Keep the sentence that the entrypoint's
   cleanup closes every Docker daemon proxy listener.

**Test scenarios:** None

**Constraints:**
- Do not add or drop a duty, and keep the glossary terms from
  `docs/contexts/runtime-security/CONTEXT.md`.
- Leave the **Paseo** and **nono** entries and all other sections unchanged.

**Verify:** compare the old and new text in `git diff docs/ARCHITECTURE.md`: every duty is still
there

**Commit:** `docs: make the ownership and hook order easier to read (#75)`
