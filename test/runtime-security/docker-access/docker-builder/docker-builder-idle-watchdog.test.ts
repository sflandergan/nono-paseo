import assert from "node:assert/strict";
import { setImmediate } from "node:timers";
import test, { type TestContext } from "node:test";
import { agentIdFrom, type AgentId } from "../../../../src/runtime-security/agent-id.ts";
import {
  DEFAULT_DOCKER_BUILDER_IDLE_MS,
  DOCKER_BUILDER_IDLE_MS_VARIABLE,
  createDockerBuilderIdleWatchdog,
  dockerBuilderIdleMs,
  type DockerBuilderIdleWatchdog,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts";

const IDLE_MS = 1_000;
const AGENT = agentIdFrom("agent-1");

interface Fixture {
  readonly watchdog: DockerBuilderIdleWatchdog;
  readonly stopped: AgentId[];
  readonly warnings: string[];
  failNextStop(): void;
}

function createFixture(t: TestContext): Fixture {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stopped: AgentId[] = [];
  const warnings: string[] = [];
  let failing = false;
  const watchdog = createDockerBuilderIdleWatchdog({
    idleMs: IDLE_MS,
    logger: { warn: (message) => warnings.push(message) },
    stopDockerBuilder: async (agentId) => {
      stopped.push(agentId);
      if (failing) {
        failing = false;
        throw new Error("daemon said no");
      }
    },
  });
  t.after(() => watchdog.close());
  return { watchdog, stopped, warnings, failNextStop: () => (failing = true) };
}

async function elapse(t: TestContext, ms: number): Promise<void> {
  t.mock.timers.tick(ms);
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("a variable that is not a positive whole number leaves the default idle time", () => {
  for (const value of ["abc", "0", "-5", "1.5", "", "99999999999999999999"]) {
    assert.equal(
      dockerBuilderIdleMs({ [DOCKER_BUILDER_IDLE_MS_VARIABLE]: value }),
      DEFAULT_DOCKER_BUILDER_IDLE_MS,
      value,
    );
  }
});

test("an idle time longer than a timer can wait leaves the default idle time", () => {
  assert.equal(
    dockerBuilderIdleMs({ [DOCKER_BUILDER_IDLE_MS_VARIABLE]: "2147483648" }),
    DEFAULT_DOCKER_BUILDER_IDLE_MS,
  );
  assert.equal(
    dockerBuilderIdleMs({ [DOCKER_BUILDER_IDLE_MS_VARIABLE]: "2147483647" }),
    2147483647,
  );
});

test("an idle Docker builder is stopped once the idle time has passed", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  watchdog.start(AGENT);
  await elapse(t, IDLE_MS - 1);
  assert.deepEqual(stopped, []);
  await elapse(t, 1);
  assert.deepEqual(stopped, [AGENT]);
});

test("an open exec connection keeps the Docker builder running past the idle time", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  const release = watchdog.connectionOpened(AGENT);
  await elapse(t, IDLE_MS * 3);
  assert.deepEqual(stopped, []);
  release();
});

test("the Docker builder stops one idle time after its last exec connection closes", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  const first = watchdog.connectionOpened(AGENT);
  const second = watchdog.connectionOpened(AGENT);
  first();
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  second();
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT]);
});

test("an exec connection that opens during the idle countdown keeps the Docker builder running until it closes", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  watchdog.start(AGENT);
  await elapse(t, IDLE_MS / 2);
  const release = watchdog.connectionOpened(AGENT);
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  release();
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT]);
});

test("starting the idle watchdog again restarts the full idle countdown", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  watchdog.start(AGENT);
  await elapse(t, IDLE_MS - 1);
  watchdog.start(AGENT);
  await elapse(t, IDLE_MS - 1);
  assert.deepEqual(stopped, []);
  await elapse(t, 1);
  assert.deepEqual(stopped, [AGENT]);
});

test("starting the idle watchdog while an exec connection is open does not start the countdown", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  const release = watchdog.connectionOpened(AGENT);
  watchdog.start(AGENT);
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  release();
});

test("releasing one connection twice counts it once", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  const first = watchdog.connectionOpened(AGENT);
  const second = watchdog.connectionOpened(AGENT);
  first();
  first();
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  second();
});

test("a Docker builder stop the daemon refuses is reported and tried again after another idle period", async (t) => {
  const { watchdog, stopped, warnings, failNextStop } = createFixture(t);
  failNextStop();
  watchdog.start(AGENT);
  await elapse(t, IDLE_MS);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^nono-paseo: .*"agent-1".*daemon said no/);
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT, AGENT]);
});

test("two agents idle independently", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  const other = agentIdFrom("agent-2");
  watchdog.start(AGENT);
  const release = watchdog.connectionOpened(other);
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT]);
  release();
});

test("an archived agent's Docker builder is not stopped once its idle watchdog is stopped", async (t) => {
  const { watchdog, stopped } = createFixture(t);
  watchdog.start(AGENT);
  watchdog.stop(AGENT);
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
});
