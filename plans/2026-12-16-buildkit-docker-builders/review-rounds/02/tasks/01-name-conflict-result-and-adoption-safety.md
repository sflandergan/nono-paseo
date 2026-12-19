# Task 01 — Explicit name-conflict result and adoption safety

**Objective:** Creating an agent's Docker builder reports a taken name as `name-conflict` instead of
`null`, and the tests prove the system behavior that matters: a container an agent created under
its Docker builder's name is never adopted.

**Feedback:** 4989016448, 4989017987.

## Context

- `createDockerBuilderContainer` in
  `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts` returns
  `ContainerId | null`; `null` means the daemon answered 409 (name taken). `null` normally means
  "a lookup found nothing usable" (`docs/CODING_GUIDELINES.md`, Absent values), so the contract is
  hidden. Its only caller is `provisionDockerBuilder` in `docker-builder-provisioner.ts`, which
  falls back to `adoptUnrecordedDockerBuilder` when it gets `null`.
- Why adoption must be strict (state this in a comment above the new provisioner test): the
  provisioner adopts whatever container holds the Docker builder's name when its record is lost. It
  records it, starts it, runs buildx's exec into it, and force-removes it on archive. The Docker
  request policy leaves the create `name` parameter unrestricted, so an agent can create its own
  container under its Docker builder's name first. The agent's container carries its owner label
  (the proxy adds it) and can use the pinned image, but it cannot carry
  `seccomp=unconfined` because the policy refuses that option from agents. So
  `findDockerBuilderContainerByName` accepts only a container with the agent's owner label, the
  pinned image, and exactly `seccomp=unconfined`. The system behavior: provisioning fails with
  `the Docker builder name … is held by a container that is not the agent's Docker builder`, the
  container is left as it was (not started, not removed), and nothing is recorded.
- `findDockerBuilderContainerByName` keeps returning `ContainerId | null`: it is a lookup.
- The fake daemon (`test/runtime-security/docker-access/fake-docker-daemon.ts`) answers 409 when a
  create names an existing container, and `addContainer(name, id, { image, running, labels,
  securityOpt })` seeds one.

## Files

- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`
- Modify: `src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`

## Steps

- [x] **Failing tests first.**
  - In `docker-builder-container.test.ts` replace the test
    `"creating the Docker builder container reports a taken name as null"` with
    `"creating the Docker builder container under a taken name reports a name conflict"`. Seed a
    container with `daemon.addContainer(BUILDER_NAME, "e".repeat(64))` and assert
    `await createDockerBuilderContainer(client, AGENT_ID)` deep-equals `{ kind: "name-conflict" }`.
  - Update the `createBuilder` helper to call `createDockerBuilderContainer`, assert
    `creation.kind === "created"`, and return `creation.id`. Keep every other test that uses it.
  - Delete the table test
    `"a container holding the Docker builder name without the builder's configuration is not the agent's Docker builder"`
    (its cases move to the provisioner below). Rename
    `"finding the agent's Docker builder by name reports the container it created"` to
    `"finding the agent's Docker builder by name returns the container the plugin created"`.
  - In `docker-builder-provisioner.test.ts` replace
    `"a foreign container holding the Docker builder name fails provisioning and names the conflict"`
    with one table test, with the reason comment from Context above it:
    `"a container that holds the Docker builder name without being the plugin's Docker builder is not adopted: provisioning fails and the container is left alone"`.
    Each subcase uses `t.test(name, …)` with a fresh fixture, seeds
    `daemon.addContainer(BUILDER_NAME, squatter, { running: false, … })`, and asserts all of:
    1. `provision()` rejects with
       `/the Docker builder name .* is held by a container that is not the agent's Docker builder/`;
    2. `daemon.container(BUILDER_NAME)?.id` is still the squatter and its `running` is still
       `false`, and `starts(daemon) === 0`;
    3. no request with method `DELETE` was received;
    4. `objects.dockerBuilder()` is `null`.
    Subcases (names state who created the container):
    - `"an agent's container from another image"`: image `"alpine"`, labels
      `{ [OWNER_LABEL]: AGENT_ID }`, `securityOpt: ["seccomp=unconfined"]`.
    - `"another agent's container"`: pinned image, labels `{ [OWNER_LABEL]: "agent-2" }`,
      `securityOpt: ["seccomp=unconfined"]`.
    - `"an agent's container from the pinned image without seccomp unconfined"`: pinned image,
      labels `{ [OWNER_LABEL]: AGENT_ID }`, `securityOpt: []`. This is the case an agent can
      actually create, so it is the one that must never be adopted.
    Keep `"an unrecorded Docker builder holding its name is adopted, recorded, and started"`
    unchanged.

- [x] **Run**
  `node --test test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts test/runtime-security/docker-access/docker-builder/docker-builder-provisioner.test.ts`.
  Expected: the container test fails on the new result shape; the provisioner subcases pass
  already (the behavior exists, only its proof moves).

- [x] **Implement.**
  - In `docker-builder-container.ts` export
    `type DockerBuilderCreation = { readonly kind: "created"; readonly id: ContainerId } | { readonly kind: "name-conflict" }`
    in the exported-types section, with a JSDoc line: the daemon created the container, or the
    Docker builder name is already held by another container.
  - Change `createDockerBuilderContainer` to return `Promise<DockerBuilderCreation>`: 409 returns
    `{ kind: "name-conflict" }`, a created ID returns `{ kind: "created", id }`, any other refusal
    still throws. Update its JSDoc ("Returns `name-conflict` when the Docker builder name is
    already in use (the daemon's 409) and throws for any other refusal").
  - In `docker-builder-provisioner.ts` replace
    `const created = await createDockerBuilderContainer(...); const id = created ?? (await adoptUnrecordedDockerBuilder(daemon, deps));`
    with
    `const creation = await createDockerBuilderContainer(...); const id = creation.kind === "created" ? creation.id : await adoptUnrecordedDockerBuilder(daemon, deps);`.
    Update the `adoptUnrecordedDockerBuilder` JSDoc to say it runs after a name conflict.

- [x] **Run** the two test files again and `pnpm run typecheck`. Expected: all pass.

- [x] **Commit:** `Report a taken Docker builder name as a name conflict and prove agents' containers are never adopted`.
