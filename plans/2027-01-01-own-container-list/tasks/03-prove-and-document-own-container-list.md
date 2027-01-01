# Task 03: Prove the listing against a real daemon and update the docs

**Objective:** The Docker integration suite proves against a real daemon that the sandbox listing
shows only the agent's containers even under `limit`, and every doc that described reduced rows
states the own-only listing instead.

**Depends on:** Task 02 (`container-list` own-only request and reply)

**Files:**
- Modify: `test/integration/scenarios/docker-access.ts` — a listing proof with its own agent
  container and a newer harness container, plus their cleanup
- Modify: `README.md` — the agent Docker objects paragraph states that only the agent's listings
  show its containers
- Modify: `docs/features/docker-access.md` — states that the container list contains only the
  agent's own containers
- Modify: `docs/features/docker-builder.md` — the ADR 0006 bullet drops its reduced-rows
  parenthetical
- Modify: `docs/adr/0006-provision-docker-builder-on-container-list.md` — a short dated note that
  reduced rows were removed by #63; the provisioning decision stands and the ADR body is not rewritten

**Declarations:** None

**Flow:**

1. `docker-access.ts`: add a listed-container name to `AgentDockerNames`
   (`uniqueName("nono-paseo-listed")`) and a newer harness container name
   (`uniqueName("nono-paseo-harness-newer")`) held by `scenarioDockerAccess`; remove both in the
   existing `finally` alongside the other names, so a failed assertion still cleans up. Extend the
   scenario doc comment to mention the listing proof.
2. New helper (for example `assertContainerListShowsOnlyOwnContainers`), called after
   `assertAgentContainerSurvivesReopen` and before the agent is archived, in this strict order:
   (a) a sandboxed `docker ps -a` succeeds — this provisions the Docker builder; (b) a sandboxed
   `docker run -d --name <listed> alpine:3.20 sleep 600` succeeds and the host daemon has the
   container; (c) `hostDocker(["run", "-d", "--name", <newer>, "alpine:3.20", "sleep", "600"])`
   starts the newer harness container on the host daemon; (d) one scripted turn runs `docker ps -a`
   and `docker ps -n 1`: the first output contains the listed container's name and neither harness
   name, and the second contains the listed container's name and neither harness name. Steps (a)
   before (b) keep the provisioned builder older than the listed container, so `-n 1` deterministically
   names it; step (c) after (b) is what fails without the owner label filter, because the daemon's
   `limit` would return the newer harness row and the reply filter would drop it, leaving the
   listing empty.
3. `README.md`: in the agent Docker objects paragraph, replace "shown in full only to that agent
   (other containers appear as reduced listing rows)" with "shown only in that agent's container
   listings", keeping the rest of the sentence.
4. `docs/features/docker-access.md`: in the "Operations are restricted to the agent's Docker
   objects" bullet, add that the container list contains only the agent's own containers.
5. `docs/features/docker-builder.md`: in the ADR 0006 bullet, change "so `docker ps` shows it
   (and reduced listing rows carry `Created`)" to "so `docker ps` shows it".
6. `docs/adr/0006-provision-docker-builder-on-container-list.md`: append a short dated note
   (dated when written, referencing #63) recording that reduced rows for other containers were
   removed and the container list now returns only the agent's own containers, its request
   carrying the owner label filter so the daemon applies `limit` after it. The provisioning
   decision in the ADR stands.

**Test scenarios:** None

**Constraints:**
- Only the listing proof is added to the scenario; the existing steps, names, and cleanup are
  otherwise unchanged.
- No other scenario file changes: the Docker builds scenario's `docker ps -a` builder proof keeps
  passing as-is.

**Verify:** `pnpm build && pnpm test:integration` — the Docker integration suite passes, including the new listing proof; if Docker is unavailable, report the exact command and exit code as failed (`docs/TESTING.md`)

**Commit:** `test: prove own-only container listing against a real daemon (#63)`
