# Task 05: Docker builder idle stopper

**Objective:** A plugin-wide idle stopper, keyed by agent, stops an agent's Docker builder after it has had no open exec connection for the idle time (15 minutes, with a test-only override).

**Dependencies:** none.

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-idle-stopper.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-idle-stopper.test.ts` (create)

**Interfaces:**
- Produces (used by task 06):
  - `DEFAULT_DOCKER_BUILDER_IDLE_MS = 900_000`, `DOCKER_BUILDER_IDLE_MS_VARIABLE = "NONO_PASEO_DOCKER_BUILDER_IDLE_MS"`
  - `dockerBuilderIdleMs(env: NodeJS.ProcessEnv): number` — the variable's value when it is a positive safe integer, else the default.
  - `interface DockerBuilderIdleStopper`:
    - `connectionOpened(agentId: AgentId): () => void` — marks the Docker builder busy and cancels its timer; the returned release is idempotent, and the last release arms the timer.
    - `armWhenIdle(agentId: AgentId): void` — (re)starts a full idle period unless a connection is open.
    - `forget(agentId: AgentId): void` — cancels the timer and drops the agent.
    - `close(): void` — cancels every timer.
  - `createDockerBuilderIdleStopper(options: { idleMs: number; stop: (agentId: AgentId) => Promise<void>; logger: DockerAccessLogger }): DockerBuilderIdleStopper`. A failed `stop` is logged with `nono-paseo:` and the timer is armed again for another idle period. Timers are unref'd so they never keep the Paseo daemon alive.

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/docker-access/docker-builder/docker-builder-idle-stopper.test.ts`:

```ts
import assert from "node:assert/strict";
import { setImmediate } from "node:timers";
import test, { type TestContext } from "node:test";
import { agentIdFrom, type AgentId } from "../../../../src/runtime-security/agent-id.ts";
import {
  DEFAULT_DOCKER_BUILDER_IDLE_MS,
  DOCKER_BUILDER_IDLE_MS_VARIABLE,
  createDockerBuilderIdleStopper,
  dockerBuilderIdleMs,
  type DockerBuilderIdleStopper,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-idle-stopper.ts";

const IDLE_MS = 1_000;
const AGENT = agentIdFrom("agent-1");

interface Fixture {
  readonly stopper: DockerBuilderIdleStopper;
  readonly stopped: AgentId[];
  readonly warnings: string[];
  failNextStop(): void;
}

function createFixture(t: TestContext): Fixture {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stopped: AgentId[] = [];
  const warnings: string[] = [];
  let failing = false;
  const stopper = createDockerBuilderIdleStopper({
    idleMs: IDLE_MS,
    logger: { warn: (message) => warnings.push(message) },
    stop: async (agentId) => {
      stopped.push(agentId);
      if (failing) {
        failing = false;
        throw new Error("daemon said no");
      }
    },
  });
  t.after(() => stopper.close());
  return { stopper, stopped, warnings, failNextStop: () => (failing = true) };
}

async function elapse(t: TestContext, ms: number): Promise<void> {
  t.mock.timers.tick(ms);
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("the idle time defaults to 15 minutes", () => {
  assert.equal(DEFAULT_DOCKER_BUILDER_IDLE_MS, 15 * 60_000);
  assert.equal(dockerBuilderIdleMs({}), 900_000);
});

test("the test-only variable sets the idle time to 5000 milliseconds", () => {
  assert.equal(dockerBuilderIdleMs({ [DOCKER_BUILDER_IDLE_MS_VARIABLE]: "5000" }), 5_000);
});

test("a variable that is not a positive whole number leaves the default idle time", () => {
  for (const value of ["abc", "0", "-5", "1.5", "", "99999999999999999999"]) {
    assert.equal(dockerBuilderIdleMs({ [DOCKER_BUILDER_IDLE_MS_VARIABLE]: value }), 900_000, value);
  }
});

test("an idle Docker builder is stopped once the idle time has passed", async (t) => {
  const { stopper, stopped } = createFixture(t);
  stopper.armWhenIdle(AGENT);
  await elapse(t, IDLE_MS - 1);
  assert.deepEqual(stopped, []);
  await elapse(t, 1);
  assert.deepEqual(stopped, [AGENT]);
});

test("an open exec connection keeps the Docker builder running past the idle time", async (t) => {
  const { stopper, stopped } = createFixture(t);
  const release = stopper.connectionOpened(AGENT);
  await elapse(t, IDLE_MS * 3);
  assert.deepEqual(stopped, []);
  release();
});

test("the last exec connection to close arms the idle timer", async (t) => {
  const { stopper, stopped } = createFixture(t);
  const first = stopper.connectionOpened(AGENT);
  const second = stopper.connectionOpened(AGENT);
  first();
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  second();
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT]);
});

test("a connection that opens while the idle timer runs cancels it", async (t) => {
  const { stopper, stopped } = createFixture(t);
  stopper.armWhenIdle(AGENT);
  await elapse(t, IDLE_MS / 2);
  const release = stopper.connectionOpened(AGENT);
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  release();
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT]);
});

test("arming an idle Docker builder again restarts the full idle period", async (t) => {
  const { stopper, stopped } = createFixture(t);
  stopper.armWhenIdle(AGENT);
  await elapse(t, IDLE_MS - 1);
  stopper.armWhenIdle(AGENT);
  await elapse(t, IDLE_MS - 1);
  assert.deepEqual(stopped, []);
  await elapse(t, 1);
  assert.deepEqual(stopped, [AGENT]);
});

test("arming while an exec connection is open does not start the idle timer", async (t) => {
  const { stopper, stopped } = createFixture(t);
  const release = stopper.connectionOpened(AGENT);
  stopper.armWhenIdle(AGENT);
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  release();
});

test("releasing one connection twice counts it once", async (t) => {
  const { stopper, stopped } = createFixture(t);
  const first = stopper.connectionOpened(AGENT);
  const second = stopper.connectionOpened(AGENT);
  first();
  first();
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
  second();
});

test("a failed stop is reported and tried again after another idle period", async (t) => {
  const { stopper, stopped, warnings, failNextStop } = createFixture(t);
  failNextStop();
  stopper.armWhenIdle(AGENT);
  await elapse(t, IDLE_MS);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^nono-paseo: .*"agent-1".*daemon said no/);
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT, AGENT]);
});

test("two agents idle independently", async (t) => {
  const { stopper, stopped } = createFixture(t);
  const other = agentIdFrom("agent-2");
  stopper.armWhenIdle(AGENT);
  const release = stopper.connectionOpened(other);
  await elapse(t, IDLE_MS);
  assert.deepEqual(stopped, [AGENT]);
  release();
});

test("a forgotten agent's Docker builder is not stopped", async (t) => {
  const { stopper, stopped } = createFixture(t);
  stopper.armWhenIdle(AGENT);
  stopper.forget(AGENT);
  await elapse(t, IDLE_MS * 2);
  assert.deepEqual(stopped, []);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-builder/docker-builder-idle-stopper.test.ts`
Expected: FAIL — `Cannot find module …/docker-builder-idle-stopper.ts`.

- [ ] **Step 3: Implement**

Create `src/runtime-security/docker-access/docker-builder/docker-builder-idle-stopper.ts`:

```ts
import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import type { DockerAccessLogger } from "../docker-access-logger.ts";

/**
 * Stops an agent's Docker builder after it has had no open exec connection for the idle time.
 */

/** Tracks each agent's Docker builder activity and stops an idle one. */
export interface DockerBuilderIdleStopper {
  /**
   * An exec connection into the agent's Docker builder opened: the builder is busy and its timer
   * is cancelled. The returned release is idempotent; the last release arms the timer.
   */
  connectionOpened(agentId: AgentId): () => void;
  /** Starts a full idle period, replacing a running one, unless a connection is open. */
  armWhenIdle(agentId: AgentId): void;
  /** Cancels the agent's timer and drops everything known about it. */
  forget(agentId: AgentId): void;
  /** Cancels every timer. */
  close(): void;
}

/** What idle stopping needs. */
export interface DockerBuilderIdleStopperOptions {
  readonly idleMs: number;
  /** Stops the agent's Docker builder; a rejection is reported and the stop is tried again. */
  readonly stop: (agentId: AgentId) => Promise<void>;
  readonly logger: DockerAccessLogger;
}

export const DEFAULT_DOCKER_BUILDER_IDLE_MS = 15 * 60_000;

/** The environment variable that overrides the idle time; it exists for the integration suite. */
export const DOCKER_BUILDER_IDLE_MS_VARIABLE = "NONO_PASEO_DOCKER_BUILDER_IDLE_MS";

/** The idle time: the override when it is a positive whole number of milliseconds, else 15 minutes. */
export function dockerBuilderIdleMs(env: NodeJS.ProcessEnv): number {
  const value = env[DOCKER_BUILDER_IDLE_MS_VARIABLE];
  if (value === undefined || !/^[1-9]\d*$/.test(value)) return DEFAULT_DOCKER_BUILDER_IDLE_MS;
  const milliseconds = Number(value);
  return Number.isSafeInteger(milliseconds) ? milliseconds : DEFAULT_DOCKER_BUILDER_IDLE_MS;
}

/** Creates the plugin-wide idle stopper. */
export function createDockerBuilderIdleStopper(
  options: DockerBuilderIdleStopperOptions,
): DockerBuilderIdleStopper {
  const activity = new Map<AgentId, AgentActivity>();

  function activityOf(agentId: AgentId): AgentActivity {
    let current = activity.get(agentId);
    if (current === undefined) {
      current = { openConnections: 0, timer: null };
      activity.set(agentId, current);
    }
    return current;
  }

  function arm(agentId: AgentId, current: AgentActivity): void {
    cancel(current);
    const timer = setTimeout(() => {
      current.timer = null;
      stopIdle(agentId, current);
    }, options.idleMs);
    timer.unref();
    current.timer = timer;
  }

  function stopIdle(agentId: AgentId, current: AgentActivity): void {
    options.stop(agentId).catch((error: unknown) => {
      options.logger.warn(
        `nono-paseo: stopping the idle Docker builder of agent "${agentId}" failed (${describeError(error)}); trying again after another idle period`,
      );
      if (activity.get(agentId) === current && current.openConnections === 0) arm(agentId, current);
    });
  }

  return {
    connectionOpened(agentId) {
      const current = activityOf(agentId);
      current.openConnections += 1;
      cancel(current);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        current.openConnections -= 1;
        if (current.openConnections === 0 && activity.get(agentId) === current) {
          arm(agentId, current);
        }
      };
    },
    armWhenIdle(agentId) {
      const current = activityOf(agentId);
      if (current.openConnections === 0) arm(agentId, current);
    },
    forget(agentId) {
      const current = activity.get(agentId);
      if (current !== undefined) cancel(current);
      activity.delete(agentId);
    },
    close() {
      for (const current of activity.values()) cancel(current);
      activity.clear();
    },
  };
}

interface AgentActivity {
  openConnections: number;
  timer: NodeJS.Timeout | null;
}

function cancel(current: AgentActivity): void {
  if (current.timer === null) return;
  clearTimeout(current.timer);
  current.timer = null;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/docker-access/docker-builder/docker-builder-idle-stopper.test.ts && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm run format
git add src/runtime-security/docker-access/docker-builder test/runtime-security/docker-access/docker-builder
git commit -m "Stop an agent's Docker builder after its exec connections have been idle"
```
