# Task 03: Docker builder name, image, and container

**Objective:** The plugin can name an agent's Docker builder, pull its pinned image, and create, inspect, start, stop, and remove its container with exactly the reviewed configuration.

**Dependencies:** none (task 02 is not required here).

**Files:**
- Create: `src/runtime-security/docker-access/docker-daemon-failure.ts`
- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-name.ts`
- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-image.ts`
- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-name.test.ts` (create)
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-image.test.ts` (create)
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts` (create)
- Test: `test/runtime-security/docker-access/request-policy/container-create-policy.test.ts` (append)
- Modify: `package.json` (`test` script: add `test/runtime-security/docker-access/docker-builder/*.test.ts`)

**Interfaces:**
- Produces (used by tasks 04–08):
  - `dockerBuilderNameFor(agentId: AgentId): DockerBuilderName`; `DockerBuilderName` is a branded string `nono-paseo-<AgentPathKey>-builder`.
  - `DOCKER_BUILDER_IMAGE: string` (`moby/buildkit@sha256:0d70…2585`), `DOCKER_BUILDER_IMAGE_REPOSITORY`, `DOCKER_BUILDER_IMAGE_DIGEST`.
  - `interface DockerBuilderImage { ensurePresent(daemon: DockerDaemonClient): Promise<void> }`, `createDockerBuilderImage(): DockerBuilderImage` (concurrent calls share one pull; rejects with the reason when the pull fails).
  - `interface DockerBuilderContainerState { readonly image: string; readonly running: boolean }`
  - `dockerBuilderContainerBody(agentId): Readonly<Record<string, unknown>>`
  - `createDockerBuilderContainer(daemon, agentId): Promise<ContainerId>`, `inspectDockerBuilderContainer(daemon, id): Promise<DockerBuilderContainerState | null>` (`null` when the daemon answers 404), `startDockerBuilderContainer(daemon, id)`, `stopDockerBuilderContainer(daemon, id)`, `removeDockerBuilderContainer(daemon, id)` — each rejects with an `Error` whose message names the operation and the daemon's status or unreachable reason.
  - `daemonFailure(operation: string, answer: DockerDaemonAnswer): Error`
  - Fake daemon (tests): `addImage(reference)`, `hasImage(reference)`, `pulls: string[]`, `pullStatus`, `startStatus`, `container(reference)`, `addContainer(name, id, options?)`; unversioned `GET /images/{name}/json`, `POST /images/create`, `POST /containers/{ref}/start|stop`; container create records the body's `Image`, answers 409 when the name is taken; container inspect answers `{ Id, Name, Config: { Image }, State: { Running } }`.

- [ ] **Step 1: Extend the fake Docker daemon**

In `test/runtime-security/docker-access/fake-docker-daemon.ts`:

1. `FakeContainer` becomes:

```ts
interface FakeContainer {
  readonly id: string;
  readonly name: string;
  image: string;
  running: boolean;
}
```

2. Add to the `FakeDockerDaemon` interface (before `close()`), replacing the existing `addContainer` line:

```ts
  /** Adds a container; it runs unless `running` is false, and its image defaults to `alpine`. */
  addContainer(
    name: string,
    id: string,
    options?: { readonly image?: string; readonly running?: boolean },
  ): void;
  /** The container with this name or ID, or `undefined`. */
  container(reference: string): FakeContainerView | undefined;
  /** Makes the daemon answer image lookups for `reference` with 200. */
  addImage(reference: string): void;
  hasImage(reference: string): boolean;
  /** References pulled through `POST /images/create`, as `repository@digest` or `repository:tag`. */
  readonly pulls: string[];
  /** The status a pull answers with; anything but 200 pulls nothing. */
  pullStatus: number;
  /** The status a container start answers with. */
  startStatus: number;
```

and above the interface add:

```ts
/** A fake container as tests observe it. */
export interface FakeContainerView {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly running: boolean;
}
```

3. In `startFakeDockerDaemon`, after `const volumes = new Set<string>();` add `const images = new Set<string>();` and `const pulls: string[] = [];`. Pass `images` to `answer(...)` (add it as a parameter after `volumes`). In the `daemon` object replace `addContainer` and add:

```ts
    pulls,
    pullStatus: 200,
    startStatus: 204,
    addContainer: (name, id, options = {}) => {
      const container: FakeContainer = {
        id,
        name,
        image: options.image ?? "alpine",
        running: options.running ?? true,
      };
      containers.set(name, container);
      containers.set(id, container);
    },
    container: (reference) => containers.get(reference),
    addImage: (reference) => {
      images.add(reference);
    },
    hasImage: (reference) => images.has(reference),
```

4. In `answer`, add the `images: Set<string>` parameter and, directly before the `switch`, add:

```ts
  const imageInspect = req.method === "GET" ? /^\/images\/(.+)\/json$/.exec(path) : null;
  if (imageInspect !== null) {
    return images.has(decodeURIComponent(imageInspect[1]))
      ? reply(res, 200, { Id: `sha256:${"a".repeat(64)}` })
      : reply(res, 404, { message: "No such image" });
  }
  if (req.method === "POST" && path === "/images/create") {
    return pullImage(daemon, images, url, res);
  }
```

5. Change the switch cases:

```ts
    case "POST containers/:ref": // POST /containers/create
      return createContainer(daemon, containers, url, res, body);
    case "GET containers/:ref/json":
      return container === undefined
        ? reply(res, 404, { message: "No such container" })
        : reply(res, 200, {
            Id: container.id,
            Name: `/${container.name}`,
            Config: { Image: container.image },
            State: { Running: container.running },
          });
    case "POST containers/:ref/start":
      return startContainer(daemon, container, res);
    case "POST containers/:ref/stop":
      return stopContainer(container, res);
```

6. Replace `createContainer` and add the new helpers:

```ts
function createContainer(
  daemon: FakeDockerDaemon,
  containers: Map<string, FakeContainer>,
  url: URL,
  res: ServerResponse,
  body: string,
): void {
  if (daemon.createStatus !== 201)
    return reply(res, daemon.createStatus, { message: "create failed" });
  const name = url.searchParams.get("name");
  if (name !== null && containers.has(name)) {
    return reply(res, 409, { message: `Conflict. The container name "/${name}" is already in use` });
  }
  const id = randomBytes(32).toString("hex");
  const image = requestBody(body)["Image"];
  daemon.addContainer(name ?? id.slice(0, 12), id, {
    image: typeof image === "string" ? image : "alpine",
    running: false,
  });
  if (daemon.createReply !== null) return replyCreateOverride(daemon.createReply, res);
  reply(res, 201, { Id: id, Warnings: [] });
}

function pullImage(
  daemon: FakeDockerDaemon,
  images: Set<string>,
  url: URL,
  res: ServerResponse,
): void {
  if (daemon.pullStatus !== 200) return reply(res, daemon.pullStatus, { message: "pull failed" });
  const fromImage = url.searchParams.get("fromImage") ?? "";
  const tag = url.searchParams.get("tag") ?? "latest";
  const reference = tag.startsWith("sha256:") ? `${fromImage}@${tag}` : `${fromImage}:${tag}`;
  daemon.pulls.push(reference);
  images.add(reference);
  reply(res, 200, '{"status":"Pull complete"}');
}

function startContainer(
  daemon: FakeDockerDaemon,
  container: FakeContainer | undefined,
  res: ServerResponse,
): void {
  if (container === undefined) return reply(res, 404, { message: "No such container" });
  if (daemon.startStatus !== 204) return reply(res, daemon.startStatus, { message: "start failed" });
  container.running = true;
  reply(res, 204, "");
}

function stopContainer(container: FakeContainer | undefined, res: ServerResponse): void {
  if (container === undefined) return reply(res, 404, { message: "No such container" });
  container.running = false;
  reply(res, 204, "");
}
```

Run the existing Docker access suites to confirm the fake changes break nothing:

Run: `pnpm test`
Expected: PASS. If an existing test relied on a second container create with the same name succeeding, give that test distinct names.

- [ ] **Step 2: Write the failing tests**

Create `test/runtime-security/docker-access/docker-builder/docker-builder-name.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../../../src/runtime-security/docker-access/agent-path-key.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";

test("the Docker builder of agent-1 is named after the agent's path key", () => {
  const agentId = agentIdFrom("agent-1");
  assert.equal(dockerBuilderNameFor(agentId), `nono-paseo-${agentPathKeyFor(agentId)}-builder`);
  assert.match(dockerBuilderNameFor(agentId), /^nono-paseo-[0-9a-f]{16}-builder$/);
});
```

Create `test/runtime-security/docker-access/docker-builder/docker-builder-image.test.ts`:

```ts
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  DOCKER_BUILDER_IMAGE,
  createDockerBuilderImage,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

async function startDaemon(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "builder-image-"));
  t.after(() => daemon.close());
  return { daemon, client: daemonClientFor(daemon) };
}

test("the Docker builder image is referenced by an immutable digest", () => {
  assert.match(DOCKER_BUILDER_IMAGE, /^moby\/buildkit@sha256:[0-9a-f]{64}$/);
});

test("an image the daemon already has is not pulled", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.addImage(DOCKER_BUILDER_IMAGE);
  await createDockerBuilderImage().ensurePresent(client);
  assert.deepEqual(daemon.pulls, []);
});

test("a missing image is pulled by its digest and found afterwards", async (t) => {
  const { daemon, client } = await startDaemon(t);
  await createDockerBuilderImage().ensurePresent(client);
  assert.deepEqual(daemon.pulls, [DOCKER_BUILDER_IMAGE]);
  assert.equal(daemon.hasImage(DOCKER_BUILDER_IMAGE), true);
});

test("an image the daemon has under another tag or digest does not count, and only the pinned image is pulled", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.addImage("moby/buildkit:rootless");
  daemon.addImage(`moby/buildkit@sha256:${"0".repeat(64)}`);
  await createDockerBuilderImage().ensurePresent(client);
  assert.deepEqual(daemon.pulls, [DOCKER_BUILDER_IMAGE]);
});

test("two requests for a missing image share one pull", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const image = createDockerBuilderImage();
  await Promise.all([image.ensurePresent(client), image.ensurePresent(client)]);
  assert.equal(daemon.pulls.length, 1);
});

test("a pull the daemon refuses with status 500 fails with that status", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.pullStatus = 500;
  await assert.rejects(createDockerBuilderImage().ensurePresent(client), /status 500/);
});
```

Create `test/runtime-security/docker-access/docker-builder/docker-builder-container.test.ts`:

```ts
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createDockerBuilderContainer,
  dockerBuilderContainerBody,
  inspectDockerBuilderContainer,
  removeDockerBuilderContainer,
  startDockerBuilderContainer,
  stopDockerBuilderContainer,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-container.ts";
import { DOCKER_BUILDER_IMAGE } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

const AGENT_ID = agentIdFrom("agent-1");
const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);

async function startDaemon(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "builder-container-"));
  t.after(() => daemon.close());
  return { daemon, client: daemonClientFor(daemon) };
}

test("the Docker builder container is rootless BuildKit with only seccomp unconfined widened", () => {
  assert.deepEqual(dockerBuilderContainerBody(AGENT_ID), {
    Image: DOCKER_BUILDER_IMAGE,
    Cmd: ["--oci-worker-no-process-sandbox"],
    Labels: { "nono-paseo.agent": "agent-1" },
    HostConfig: { SecurityOpt: ["seccomp=unconfined"] },
  });
});

test("the Docker builder container is created under the agent's Docker builder name from its reviewed configuration", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createDockerBuilderContainer(client, AGENT_ID);
  const created = daemon.received.find((entry) => entry.path.startsWith("/containers/create"));
  assert.equal(created?.path, `/containers/create?name=${BUILDER_NAME}`);
  assert.deepEqual(JSON.parse(created?.body ?? ""), dockerBuilderContainerBody(AGENT_ID));
  assert.equal(daemon.container(BUILDER_NAME)?.id, id);
});

test("creating the Docker builder container fails with the daemon's message when the name is taken", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.addContainer(BUILDER_NAME, "e".repeat(64));
  await assert.rejects(
    createDockerBuilderContainer(client, AGENT_ID),
    /status 409.*already in use/,
  );
});

test("inspecting a Docker builder container reports its image and whether it runs", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = parseContainerId("b".repeat(64));
  assert.ok(id !== null);
  daemon.addContainer("builder", id, { image: DOCKER_BUILDER_IMAGE, running: false });
  assert.deepEqual(await inspectDockerBuilderContainer(client, id), {
    image: DOCKER_BUILDER_IMAGE,
    running: false,
  });
});

test("inspecting a Docker builder container the daemon does not have reports it as missing", async (t) => {
  const { client } = await startDaemon(t);
  const id = parseContainerId("c".repeat(64));
  assert.ok(id !== null);
  assert.equal(await inspectDockerBuilderContainer(client, id), null);
});

test("starting and stopping a Docker builder container changes whether it runs", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createDockerBuilderContainer(client, AGENT_ID);
  await startDockerBuilderContainer(client, id);
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  await stopDockerBuilderContainer(client, id);
  assert.equal(daemon.container(BUILDER_NAME)?.running, false);
});

test("starting a Docker builder container the daemon refuses fails with its status", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createDockerBuilderContainer(client, AGENT_ID);
  daemon.startStatus = 500;
  await assert.rejects(startDockerBuilderContainer(client, id), /starting.*status 500/);
});

test("removing a Docker builder container the daemon no longer has succeeds", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createDockerBuilderContainer(client, AGENT_ID);
  await removeDockerBuilderContainer(client, id);
  assert.equal(daemon.container(BUILDER_NAME), undefined);
  await removeDockerBuilderContainer(client, id);
});
```

Append to `container-create-policy.test.ts` (after `only the no-new-privileges security option is allowed`):

```ts
test("an agent cannot give its container seccomp unconfined, which only the plugin gives its Docker builder", () => {
  assertDenies(decideCreate(withHostConfig({ SecurityOpt: ["seccomp=unconfined"] })), {
    status: "forbidden",
    reason: 'SecurityOpt must be one of "no-new-privileges", "no-new-privileges:true"',
  });
});
```

In `package.json`, add `test/runtime-security/docker-access/docker-builder/*.test.ts` to the `test` script's file list (after `docker-access/*.test.ts`).

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-builder/*.test.ts`
Expected: FAIL — `Cannot find module …/docker-builder-name.ts` (and the other two modules).

- [ ] **Step 4: Implement**

Create `src/runtime-security/docker-access/docker-daemon-failure.ts`:

```ts
import type { DockerDaemonAnswer } from "./docker-daemon-client.ts";
import { isJsonObject } from "./strict-json.ts";

/**
 * Describes a Docker daemon answer that was not the one an operation expected.
 */

/**
 * Returns an error whose message names the operation and either the daemon's HTTP status and
 * `message`, or why the daemon was unreachable.
 */
export function daemonFailure(operation: string, answer: DockerDaemonAnswer): Error {
  if (!answer.reachable) {
    return new Error(`${operation} failed: Docker daemon unreachable (${answer.reason})`);
  }
  const message =
    isJsonObject(answer.json) && typeof answer.json["message"] === "string"
      ? `: ${answer.json["message"]}`
      : "";
  return new Error(`${operation} failed with status ${answer.status}${message}`);
}
```

Create `src/runtime-security/docker-access/docker-builder/docker-builder-name.ts`:

```ts
import type { AgentId } from "../../agent-id.ts";
import { agentPathKeyFor } from "../agent-path-key.ts";

/**
 * The name of an agent's Docker builder container.
 */

declare const dockerBuilderNameBrand: unique symbol;

/**
 * The name of one agent's Docker builder container, `nono-paseo-<agent path key>-builder`.
 *
 * Created only by `dockerBuilderNameFor`. The name is how buildx and the Docker request policy's
 * clients refer to the Docker builder; ownership is always judged by the recorded container ID.
 */
export type DockerBuilderName = string & { readonly [dockerBuilderNameBrand]: "DockerBuilderName" };

/** Returns the agent's Docker builder name, built from the same key as its generated volume names. */
export function dockerBuilderNameFor(agentId: AgentId): DockerBuilderName {
  return `nono-paseo-${agentPathKeyFor(agentId)}-builder` as DockerBuilderName;
}
```

Create `src/runtime-security/docker-access/docker-builder/docker-builder-image.ts`:

```ts
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";

/**
 * The pinned image of the Docker builder and making it present in the daemon's image store.
 */

/** Makes the pinned Docker builder image present in the daemon. */
export interface DockerBuilderImage {
  /**
   * Resolves once the daemon has the image, pulling it when missing; concurrent calls share one
   * pull. Rejects with the reason when the daemon is unreachable or the pull fails.
   */
  ensurePresent(daemon: DockerDaemonClient): Promise<void>;
}

export const DOCKER_BUILDER_IMAGE_REPOSITORY = "moby/buildkit";

/**
 * The multi-platform index digest of `moby/buildkit:rootless` resolved on 2026-12-16. The
 * reference carries no tag: the daemon matches by digest, and "rootless" is a property of it.
 */
export const DOCKER_BUILDER_IMAGE_DIGEST =
  "sha256:0d706fe3ed5604c894881c3c2b15a15f786f90520c3e40d3954b93c03db52585";

/** The image reference every Docker builder container is created from. */
export const DOCKER_BUILDER_IMAGE = `${DOCKER_BUILDER_IMAGE_REPOSITORY}@${DOCKER_BUILDER_IMAGE_DIGEST}`;

/** Creates the Docker builder image, whose pulls are shared plugin-wide. */
export function createDockerBuilderImage(): DockerBuilderImage {
  let inFlight: Promise<void> | null = null;
  return {
    ensurePresent(daemon) {
      inFlight ??= makePresent(daemon).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

async function makePresent(daemon: DockerDaemonClient): Promise<void> {
  if (await isPresent(daemon)) return;
  const query = new URLSearchParams({
    fromImage: DOCKER_BUILDER_IMAGE_REPOSITORY,
    tag: DOCKER_BUILDER_IMAGE_DIGEST,
  });
  const pulled = await daemon.requestJson("POST", `/images/create?${query.toString()}`);
  if (!pulled.reachable || pulled.status !== 200) {
    throw daemonFailure(`pulling ${DOCKER_BUILDER_IMAGE}`, pulled);
  }
  // A pull that fails after it started still answers 200; only the image's presence proves it.
  if (!(await isPresent(daemon))) {
    throw new Error(`pulling ${DOCKER_BUILDER_IMAGE} did not make the image available`);
  }
}

async function isPresent(daemon: DockerDaemonClient): Promise<boolean> {
  const answer = await daemon.requestJson("GET", `/images/${DOCKER_BUILDER_IMAGE}/json`);
  if (answer.reachable && answer.status === 200) return true;
  if (answer.reachable && answer.status === 404) return false;
  throw daemonFailure(`inspecting ${DOCKER_BUILDER_IMAGE}`, answer);
}
```

Create `src/runtime-security/docker-access/docker-builder/docker-builder-container.ts`:

```ts
import type { AgentId } from "../../agent-id.ts";
import type { DockerDaemonAnswer, DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";
import { parseContainerId, type ContainerId } from "../docker-object-id.ts";
import { OWNER_LABEL } from "../request-policy/owner-label.ts";
import { isJsonObject } from "../strict-json.ts";
import { DOCKER_BUILDER_IMAGE } from "./docker-builder-image.ts";
import { dockerBuilderNameFor } from "./docker-builder-name.ts";

/**
 * The Docker builder's container: its reviewed configuration and the daemon calls that create,
 * inspect, start, stop, and remove it on the agent's behalf.
 */

/** What provisioning needs to know about a Docker builder container. */
export interface DockerBuilderContainerState {
  /** The image reference the container was created from. */
  readonly image: string;
  readonly running: boolean;
}

/**
 * The container create body of an agent's Docker builder: rootless BuildKit without its process
 * sandbox, `seccomp=unconfined` as the only widened option (rootless BuildKit needs a user
 * namespace, which Docker's default seccomp profile blocks), and nothing else added — no
 * capabilities, host mounts, devices, restart policy, or non-default network. Only the plugin
 * sends this; the Docker request policy still refuses `seccomp=unconfined` from agents.
 */
export function dockerBuilderContainerBody(agentId: AgentId): Readonly<Record<string, unknown>> {
  return {
    Image: DOCKER_BUILDER_IMAGE,
    Cmd: ["--oci-worker-no-process-sandbox"],
    Labels: { [OWNER_LABEL]: agentId },
    HostConfig: { SecurityOpt: ["seccomp=unconfined"] },
  };
}

/** Creates the agent's Docker builder container, stopped, and returns its ID. */
export async function createDockerBuilderContainer(
  daemon: DockerDaemonClient,
  agentId: AgentId,
): Promise<ContainerId> {
  const name = encodeURIComponent(dockerBuilderNameFor(agentId));
  const answer = await daemon.requestJson(
    "POST",
    `/containers/create?name=${name}`,
    JSON.stringify(dockerBuilderContainerBody(agentId)),
  );
  const id =
    answer.reachable && answer.status === 201 && isJsonObject(answer.json)
      ? parseContainerId(answer.json["Id"])
      : null;
  if (id === null) throw daemonFailure("creating the Docker builder container", answer);
  return id;
}

/** Reads the container's image and running state; `null` when the daemon has no such container. */
export async function inspectDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<DockerBuilderContainerState | null> {
  const answer = await daemon.requestJson("GET", `/containers/${id}/json`);
  if (answer.reachable && answer.status === 404) return null;
  const state = answer.reachable && answer.status === 200 ? readState(answer.json) : null;
  if (state === null) throw daemonFailure("inspecting the Docker builder container", answer);
  return state;
}

/** Starts the container; one that already runs is not an error. */
export async function startDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<void> {
  const answer = await daemon.requestJson("POST", `/containers/${id}/start`);
  if (!isOneOf(answer, [204, 304])) {
    throw daemonFailure("starting the Docker builder container", answer);
  }
}

/** Stops the container; one that is stopped or gone is not an error. */
export async function stopDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<void> {
  const answer = await daemon.requestJson("POST", `/containers/${id}/stop`);
  if (!isOneOf(answer, [204, 304, 404])) {
    throw daemonFailure("stopping the Docker builder container", answer);
  }
}

/** Force-removes the container and its anonymous volumes; one that is already gone is not an error. */
export async function removeDockerBuilderContainer(
  daemon: DockerDaemonClient,
  id: ContainerId,
): Promise<void> {
  const answer = await daemon.requestJson("DELETE", `/containers/${id}?force=1&v=1`);
  if (!isOneOf(answer, [204, 404])) {
    throw daemonFailure("removing the Docker builder container", answer);
  }
}

function readState(json: unknown): DockerBuilderContainerState | null {
  if (!isJsonObject(json)) return null;
  const config = json["Config"];
  const state = json["State"];
  if (!isJsonObject(config) || !isJsonObject(state)) return null;
  const image = config["Image"];
  const running = state["Running"];
  return typeof image === "string" && typeof running === "boolean" ? { image, running } : null;
}

function isOneOf(answer: DockerDaemonAnswer, statuses: readonly number[]): boolean {
  return answer.reachable && statuses.includes(answer.status);
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test test/runtime-security/docker-access/docker-builder/*.test.ts test/runtime-security/docker-access/request-policy/container-create-policy.test.ts && pnpm test && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
pnpm run format
git add package.json src/runtime-security/docker-access test/runtime-security/docker-access
git commit -m "Add the Docker builder's name, pinned image, and container operations"
```
