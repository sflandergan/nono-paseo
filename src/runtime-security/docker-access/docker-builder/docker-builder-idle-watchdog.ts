import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import type { PluginLogger } from "../../plugin-logger.ts";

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
  /** Whether an exec connection into the agent's Docker builder is open. */
  hasOpenConnection(agentId: AgentId): boolean;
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
  readonly logger: PluginLogger;
}

export const DEFAULT_DOCKER_BUILDER_IDLE_MS = 15 * 60_000;

/** The environment variable that overrides the idle time; it exists for the integration suite. */
export const DOCKER_BUILDER_IDLE_MS_VARIABLE = "NONO_PASEO_DOCKER_BUILDER_IDLE_MS";

const MAX_TIMER_DELAY_MS = 2_147_483_647; // setTimeout treats longer delays as 1 ms

/** The idle time: the override when it is a positive whole number of milliseconds a timer can wait, else 15 minutes. */
export function dockerBuilderIdleMs(env: NodeJS.ProcessEnv): number {
  const value = env[DOCKER_BUILDER_IDLE_MS_VARIABLE];
  if (value === undefined || !/^[1-9]\d*$/.test(value)) return DEFAULT_DOCKER_BUILDER_IDLE_MS;
  const milliseconds = Number(value);
  return milliseconds <= MAX_TIMER_DELAY_MS ? milliseconds : DEFAULT_DOCKER_BUILDER_IDLE_MS;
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
    hasOpenConnection: (agentId) => (activity.get(agentId)?.openConnections ?? 0) > 0,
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
