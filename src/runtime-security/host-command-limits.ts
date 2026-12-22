/**
 * Limits for host commands the plugin runs during a hook: captured output size and Docker CLI run
 * time.
 */

/**
 * The most stdout or stderr the plugin captures from one host command. Every command it runs
 * (`nono`, `docker info`, `docker buildx create`) prints at most a few kilobytes; the cap only
 * bounds memory in the Paseo daemon process if a command misbehaves, and exceeding it fails that
 * command.
 */
export const HOST_COMMAND_OUTPUT_LIMIT_BYTES = 1024 * 1024;

/**
 * The longest a host Docker CLI run during an opening may take before the hook deadline caps it
 * further; measured runs take about 0.5 s.
 */
export const DOCKER_CLI_TIMEOUT_MS = 15_000;

/** The time a host command may run: `limitMs`, cut to what is left before `deadline`, at least 1 ms. */
export function hostCommandTimeoutMs(limitMs: number, deadline: number, now = Date.now()): number {
  return Math.max(1, Math.min(limitMs, deadline - now));
}
