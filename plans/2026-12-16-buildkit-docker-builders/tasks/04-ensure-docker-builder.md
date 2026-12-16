# Task 04: Ensure the Docker builder runs

**Objective:** One call makes sure an agent's Docker builder exists from the pinned image, is recorded as an Agent Docker object, and is running; concurrent calls share one operation.

**Dependencies:** task 02 (`dockerBuilder()`, `recordDockerBuilder`), task 03 (container operations, image, fake daemon).

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-ensurer.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-ensurer.test.ts` (create)

**Interfaces:**
- Consumes: `AgentDockerObjects` (`dockerBuilder()`, `recordDockerBuilder`, `remove`), `DockerBuilderImage.ensurePresent`, the container operations and `DOCKER_BUILDER_IMAGE` from task 03.
- Produces (used by task 06):
  - `interface DockerBuilderEnsurer { ensureRunning(): Promise<void> }` — resolves when the Docker builder runs; rejects with an `Error` carrying the reason otherwise.
  - `interface DockerBuilderEnsurerDependencies { readonly agentId: AgentId; readonly objects: AgentDockerObjects; readonly daemon: () => Promise<DockerDaemonClient>; readonly image: DockerBuilderImage }`
  - `createDockerBuilderEnsurer(deps: DockerBuilderEnsurerDependencies): DockerBuilderEnsurer`

Behaviour (spec "Ensuring the Docker builder runs"): no recorded builder → pull if needed, create, record, start; recorded builder from another image → remove, then as above; recorded builder missing in the daemon → forget it, then as above; recorded builder stopped → start it. The builder is identified by its recorded ID only, so an agent's own container squatting on the name makes the create fail (409) and nothing else.

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/docker-access/docker-builder/docker-builder-ensurer.test.ts`:

```ts
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
} from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { createDockerBuilderEnsurer } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-ensurer.ts";
import {
  DOCKER_BUILDER_IMAGE,
  createDockerBuilderImage,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import {
  parseContainerId,
  type ContainerId,
} from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

const AGENT_ID = agentIdFrom("agent-1");
const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);

interface Fixture {
  readonly daemon: FakeDockerDaemon;
  readonly objects: AgentDockerObjects;
  readonly ensureRunning: () => Promise<void>;
}

async function createFixture(t: TestContext): Promise<Fixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "builder-ensurer-"));
  t.after(() => daemon.close());
  const client = daemonClientFor(daemon);
  const objects = createAgentDockerObjects(
    {
      agentId: AGENT_ID,
      containers: [],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
      dockerBuilder: null,
    },
    async () => {},
  );
  const ensurer = createDockerBuilderEnsurer({
    agentId: AGENT_ID,
    objects,
    daemon: async () => client,
    image: createDockerBuilderImage(),
  });
  return { daemon, objects, ensureRunning: () => ensurer.ensureRunning() };
}

function containerIdOf(character: string): ContainerId {
  const id = parseContainerId(character.repeat(64));
  assert.ok(id !== null);
  return id;
}

function creations(daemon: FakeDockerDaemon): number {
  return daemon.received.filter(
    (entry) => entry.method === "POST" && entry.path.startsWith("/containers/create"),
  ).length;
}

function starts(daemon: FakeDockerDaemon): number {
  return daemon.received.filter((entry) => entry.path.endsWith("/start")).length;
}

test("the first ensure pulls the image, creates the Docker builder, records it, and starts it", async (t) => {
  const { daemon, objects, ensureRunning } = await createFixture(t);
  await ensureRunning();
  const builder = daemon.container(BUILDER_NAME);
  assert.deepEqual(daemon.pulls, [DOCKER_BUILDER_IMAGE]);
  assert.equal(builder?.running, true);
  assert.equal(builder?.image, DOCKER_BUILDER_IMAGE);
  assert.equal(objects.dockerBuilder(), builder?.id);
  assert.equal(objects.hasContainer(objects.dockerBuilder() ?? containerIdOf("0")), true);
});

test("a recorded Docker builder that is stopped is started without creating another", async (t) => {
  const { daemon, objects, ensureRunning } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, { image: DOCKER_BUILDER_IMAGE, running: false });
  await objects.recordDockerBuilder(id);
  await ensureRunning();
  assert.equal(creations(daemon), 0);
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("a recorded Docker builder that is running is left alone", async (t) => {
  const { daemon, objects, ensureRunning } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, { image: DOCKER_BUILDER_IMAGE, running: true });
  await objects.recordDockerBuilder(id);
  await ensureRunning();
  assert.equal(creations(daemon), 0);
  assert.equal(starts(daemon), 0);
});

test("a recorded Docker builder created from an older image is replaced by one from the pinned image", async (t) => {
  const { daemon, objects, ensureRunning } = await createFixture(t);
  const old = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, old, { image: "moby/buildkit@sha256:old", running: true });
  await objects.recordDockerBuilder(old);
  await ensureRunning();
  assert.equal(daemon.container(old), undefined);
  assert.equal(objects.hasContainer(old), false);
  assert.equal(daemon.container(BUILDER_NAME)?.image, DOCKER_BUILDER_IMAGE);
  assert.equal(objects.dockerBuilder(), daemon.container(BUILDER_NAME)?.id);
});

test("a recorded Docker builder the daemon no longer has is created again", async (t) => {
  const { daemon, objects, ensureRunning } = await createFixture(t);
  const gone = containerIdOf("b");
  await objects.recordDockerBuilder(gone);
  await ensureRunning();
  assert.equal(objects.hasContainer(gone), false);
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  assert.equal(objects.dockerBuilder(), daemon.container(BUILDER_NAME)?.id);
});

test("three simultaneous ensures create the Docker builder once", async (t) => {
  const { daemon, ensureRunning } = await createFixture(t);
  await Promise.all([ensureRunning(), ensureRunning(), ensureRunning()]);
  assert.equal(creations(daemon), 1);
});

test("an ensure after a failed one tries again", async (t) => {
  const { daemon, ensureRunning } = await createFixture(t);
  daemon.createStatus = 500;
  await assert.rejects(ensureRunning(), /creating the Docker builder container failed.*status 500/);
  daemon.createStatus = 201;
  await ensureRunning();
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("an agent's own container with the Docker builder's name makes ensuring fail and stays untouched", async (t) => {
  const { daemon, objects, ensureRunning } = await createFixture(t);
  const squatter = containerIdOf("e");
  daemon.addContainer(BUILDER_NAME, squatter, { image: "alpine", running: true });
  await assert.rejects(ensureRunning(), /status 409/);
  assert.equal(daemon.container(BUILDER_NAME)?.id, squatter);
  assert.equal(objects.dockerBuilder(), null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-builder/docker-builder-ensurer.test.ts`
Expected: FAIL — `Cannot find module …/docker-builder-ensurer.ts`.

- [ ] **Step 3: Implement**

Create `src/runtime-security/docker-access/docker-builder/docker-builder-ensurer.ts`:

```ts
import type { AgentId } from "../../agent-id.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { ContainerId } from "../docker-object-id.ts";
import {
  createDockerBuilderContainer,
  inspectDockerBuilderContainer,
  removeDockerBuilderContainer,
  startDockerBuilderContainer,
} from "./docker-builder-container.ts";
import { DOCKER_BUILDER_IMAGE, type DockerBuilderImage } from "./docker-builder-image.ts";

/**
 * Ensures one agent's Docker builder exists, is current, is recorded as an Agent Docker object,
 * and runs.
 */

/** Makes an agent's Docker builder run. */
export interface DockerBuilderEnsurer {
  /**
   * Resolves when the Docker builder runs. Concurrent calls share one operation; a failed
   * operation is not remembered, so the next call tries again. Rejects with the reason.
   */
  ensureRunning(): Promise<void>;
}

/** What ensuring one agent's Docker builder needs. */
export interface DockerBuilderEnsurerDependencies {
  readonly agentId: AgentId;
  /** The agent's Docker objects; the recorded container ID is the only way the builder is found. */
  readonly objects: AgentDockerObjects;
  /** Resolves the host Docker daemon; rejects when it is unavailable. */
  readonly daemon: () => Promise<DockerDaemonClient>;
  readonly image: DockerBuilderImage;
}

/** Creates the ensurer of one agent's Docker builder. */
export function createDockerBuilderEnsurer(
  deps: DockerBuilderEnsurerDependencies,
): DockerBuilderEnsurer {
  let inFlight: Promise<void> | null = null;
  return {
    ensureRunning() {
      inFlight ??= ensure(deps).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

async function ensure(deps: DockerBuilderEnsurerDependencies): Promise<void> {
  const daemon = await deps.daemon();
  const recorded = deps.objects.dockerBuilder();
  if (recorded !== null && (await runRecordedBuilder(daemon, recorded, deps.objects))) return;
  await deps.image.ensurePresent(daemon);
  const id = await createDockerBuilderContainer(daemon, deps.agentId);
  await deps.objects.recordDockerBuilder(id);
  await startDockerBuilderContainer(daemon, id);
}

/**
 * Starts the recorded Docker builder when it is current and stopped. Returns false after it
 * forgets a builder that is missing or created from another image, removing the latter.
 */
async function runRecordedBuilder(
  daemon: DockerDaemonClient,
  id: ContainerId,
  objects: AgentDockerObjects,
): Promise<boolean> {
  const state = await inspectDockerBuilderContainer(daemon, id);
  if (state?.image === DOCKER_BUILDER_IMAGE) {
    if (!state.running) await startDockerBuilderContainer(daemon, id);
    return true;
  }
  if (state !== null) await removeDockerBuilderContainer(daemon, id);
  await objects.remove({ kind: "container", id });
  return false;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/docker-access/docker-builder/docker-builder-ensurer.test.ts && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm run format
git add src/runtime-security/docker-access/docker-builder test/runtime-security/docker-access/docker-builder
git commit -m "Ensure an agent's Docker builder exists, is current, and runs"
```
