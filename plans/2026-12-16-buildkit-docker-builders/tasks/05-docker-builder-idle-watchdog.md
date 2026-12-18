# Task 05: Docker builder idle watchdog

**Objective:** A plugin-wide idle watchdog, keyed by agent, stops an agent's Docker builder after it has had no open exec connection for the idle time (15 minutes, with a test-only override).

**Dependencies:** none.

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.test.ts` (create)

**Interfaces:**
- Produces (used by task 06):
  - `DEFAULT_DOCKER_BUILDER_IDLE_MS = 900_000`, `DOCKER_BUILDER_IDLE_MS_VARIABLE = "NONO_PASEO_DOCKER_BUILDER_IDLE_MS"`
  - `dockerBuilderIdleMs(env: NodeJS.ProcessEnv): number` — the variable's value when it is a positive safe integer, else the default.
  - `interface DockerBuilderIdleWatchdog`:
    - `connectionOpened(agentId: AgentId): () => void` — marks the Docker builder busy and cancels its countdown; the returned release is idempotent, and the last release starts the countdown.
    - `start(agentId: AgentId): void` — starts or restarts the full idle countdown unless a connection is open.
    - `stop(agentId: AgentId): void` — cancels the countdown and drops the agent.
    - `close(): void` — cancels every countdown.
  - `createDockerBuilderIdleWatchdog(options: { idleMs: number; stopDockerBuilder: (agentId: AgentId) => Promise<void>; logger: DockerAccessLogger }): DockerBuilderIdleWatchdog`. A failed `stopDockerBuilder` is logged with `nono-paseo:` and the countdown starts again for another idle period. Countdown timers are unref'd so they never keep the Paseo daemon alive.

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.test.ts`
Expected: FAIL — `Cannot find module …/docker-builder-idle-watchdog.ts`.

- [ ] **Step 3: Implement**

Create `src/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.ts`:

```ts
import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import type { DockerAccessLogger } from "../docker-access-logger.ts";

/**
 * Stops an agent's Docker builder after it has had no open exec connection for the idle time.
 */

/** Tracks each agent's Docker builder activity and stops an idle one. */
export interface DockerBuilderIdleWatchdog {
  /**
   * An exec connection into the agent's Docker builder opened: the builder is busy and its
   * countdown is cancelled. The returned release is idempotent; the last release starts the
   * countdown.
   */
  connectionOpened(agentId: AgentId): () => void;
  /** Starts the full idle countdown, replacing a running one, unless a connection is open. */
  start(agentId: AgentId): void;
  /** Cancels the agent's countdown and drops everything known about it; used when it is archived. */
  stop(agentId: AgentId): void;
  /** Cancels every countdown. */
  close(): void;
}

/** What the idle watchdog needs. */
export interface DockerBuilderIdleWatchdogOptions {
  readonly idleMs: number;
  /** Stops the agent's Docker builder; a rejection is reported and the stop is tried again. */
  readonly stopDockerBuilder: (agentId: AgentId) => Promise<void>;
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

/** Creates the plugin-wide idle watchdog. */
export function createDockerBuilderIdleWatchdog(
  options: DockerBuilderIdleWatchdogOptions,
): DockerBuilderIdleWatchdog {
  const activity = new Map<AgentId, AgentActivity>();

  function activityOf(agentId: AgentId): AgentActivity {
    let current = activity.get(agentId);
    if (current === undefined) {
      current = { openConnections: 0, timer: null };
      activity.set(agentId, current);
    }
    return current;
  }

  function startCountdown(agentId: AgentId, current: AgentActivity): void {
    cancel(current);
    const timer = setTimeout(() => {
      current.timer = null;
      stopIdleDockerBuilder(agentId, current);
    }, options.idleMs);
    timer.unref();
    current.timer = timer;
  }

  function stopIdleDockerBuilder(agentId: AgentId, current: AgentActivity): void {
    options.stopDockerBuilder(agentId).catch((error: unknown) => {
      options.logger.warn(
        `nono-paseo: stopping the idle Docker builder of agent "${agentId}" failed (${describeError(error)}); trying again after another idle period`,
      );
      if (activity.get(agentId) === current && current.openConnections === 0) {
        startCountdown(agentId, current);
      }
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
          startCountdown(agentId, current);
        }
      };
    },
    start(agentId) {
      const current = activityOf(agentId);
      if (current.openConnections === 0) startCountdown(agentId, current);
    },
    stop(agentId) {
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

Run: `node --test test/runtime-security/docker-access/docker-builder/docker-builder-idle-watchdog.test.ts && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm run format
git add src/runtime-security/docker-access/docker-builder test/runtime-security/docker-access/docker-builder
git commit -m "Stop an agent's Docker builder after its exec connections have been idle"
```
