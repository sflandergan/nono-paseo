# Task 02 — Adopt our Docker builder when it holds its name unrecorded

**Objective:** When creating the Docker builder fails because a container already holds its name,
provisioning adopts that container if it is this agent's Docker builder, and otherwise fails with
a message that says what holds the name.

**Finding:** F4 (low). Operator decision D2: adopt it if it is ours.

## Context

All paths are under `src/runtime-security/docker-access/` unless they are absolute.

- `docker-builder/docker-builder-provisioner.ts` `provisionDockerBuilder`:
  - With a recorded builder, it inspects by ID (`runRecordedBuilder`).
  - Otherwise it runs `image.ensurePresent`, then `createDockerBuilderContainer` (name
    `nono-paseo-<agent path key>-builder`), then `objects.recordDockerBuilder(id)`, then
    `startDockerBuilderContainer`.
- `docker-builder/docker-builder-container.ts`:
  - `createDockerBuilderContainer` throws `daemonFailure(...)` on any status other than 201.
  - The container body sets `Labels: { [OWNER_LABEL]: agentId }`. `OWNER_LABEL` comes from
    `request-policy/owner-label.ts`.
- The record can be lost while the container still exists in two ways:
  - The objects file is unreadable and loads as empty (`agent-docker-objects-file.ts`).
  - A save failed; this is only logged.
- Every later inspect then gets a 409 from create and answers 500. The old container leaks.
- `spec.md` (section "Docker builder", lines about "an agent's own container squatting on the
  name") covers only the agent's own container.

**Adoption is safe only for a container the plugin created as this agent's Docker builder.**
Agents can create containers and set labels, but the Docker request policy fixes
`nono-paseo.agent` to the agent's own ID and refuses `seccomp=unconfined`. A container is
adopted only when all of these hold:

- its `Config.Labels[OWNER_LABEL]` equals the agent ID;
- its `Config.Image` equals `DOCKER_BUILDER_IMAGE`;
- its `HostConfig.SecurityOpt` is exactly `["seccomp=unconfined"]`.

Before adopting, confirm in
`request-policy/route-policies/container-create/host-config-fields.ts` that agents cannot send
`seccomp=unconfined`; the previous review recorded that `SecurityOpt` is limited to
`no-new-privileges`. If that does not hold, stop and report instead of adopting.

## Files

- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`
- Modify: `plans/2026-12-16-buildkit-docker-builders/spec.md`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`

## Steps

- [ ] **Fake daemon keeps labels and security options.**
  - In `fake-docker-daemon.ts`, store `labels: Record<string, string>` and
    `securityOpt: string[]` on each `FakeContainer`.
  - Fill them from the create body (`Labels`, `HostConfig.SecurityOpt`), and accept them as
    `addContainer` options (`labels?`, `securityOpt?`). Both default to empty.
  - Return them from `GET /containers/{ref}/json` as `Config.Labels` and
    `HostConfig.SecurityOpt`, next to the existing `Config.Image` and `State.Running`.
  - Make container inspect resolve by name as well as by ID, if it doesn't already.

- [ ] **Failing tests (container).** In `docker-builder-container.test.ts`:
  - `"finding the agent's Docker builder by name reports the container it created"`: create a
    builder, then call `findDockerBuilderContainerByName(client, AGENT_ID)` and expect the created
    ID.
  - `"a container holding the Docker builder name without the builder's configuration is not the agent's Docker builder"`:
    one subcase each for a different owner label, a different image, and missing
    `seccomp=unconfined`; each expects `null`.

- [ ] **Failing tests (provisioner).** In `docker-builder-provisioner.test.ts`:
  - `"an unrecorded Docker builder holding its name is adopted, recorded, and started"`:
    - Add a stopped container named `BUILDER_NAME` with the agent's owner label, the pinned image
      and `seccomp=unconfined`.
    - Provision.
    - Expect no new create, `objects.dockerBuilder()` equal to that ID, and the container running.
  - `"a foreign container holding the Docker builder name fails provisioning and names the conflict"`:
    - Add a container with that name and the default `alpine` image.
    - Provision rejects with
      `/the Docker builder name .* is held by a container that is not the agent's Docker builder/`.
    - Nothing is recorded.

- [ ] **Verify the tests fail:**
  `node --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`

- [ ] **Implement lookup by name.** In `docker-builder-container.ts`:
  - Export `findDockerBuilderContainerByName(daemon, agentId): Promise<ContainerId | null>`. It
    sends `GET /containers/<encoded name>/json`. A 404 returns `null`. A 200 that passes the
    three checks above returns the parsed `Id`. A 200 that fails them returns `null`. Any other
    answer throws `daemonFailure("inspecting the Docker builder name", answer)`.
  - Document that ownership is decided by the plugin-only configuration, not by the name.
  - Make `createDockerBuilderContainer` throw a distinguishable error on 409, for example by
    returning `null` for a 409 and keeping `daemonFailure` for everything else. Update its JSDoc.

- [ ] **Implement adoption.** In `docker-builder-provisioner.ts`, when create reports the name
  is taken:
  1. Call `findDockerBuilderContainerByName`.
  2. If it returns an ID, call `objects.recordDockerBuilder(id)` and then
     `startDockerBuilderContainer(daemon, id)`. The start already accepts 304.
  3. If it returns `null`, throw
     ``new Error(`the Docker builder name ${dockerBuilderNameFor(agentId)} is held by a container that is not the agent's Docker builder`)``.

  Update the module and interface JSDoc. The recorded ID is still how the builder is found
  afterwards; the name is consulted only to recover a lost record.

- [ ] **Update the spec.** In `spec.md`, extend the paragraph that says the Docker builder is
  "identified by its recorded ID, never by name". Say that when the record is lost but the
  agent's Docker builder still holds its name, provisioning adopts it after checking the owner
  label, pinned image, and `seccomp=unconfined` (a combination only the plugin can create). Any
  other container holding the name fails provisioning with the message above.

- [ ] **Verify the tests pass:** run the same command; all tests pass. Then run
  `pnpm run typecheck`, `pnpm run format`, and `pnpm test`.

- [ ] **Commit:** `Adopt an agent's unrecorded Docker builder that still holds its name`
