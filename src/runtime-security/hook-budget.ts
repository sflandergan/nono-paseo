/**
 * The time Paseo gives one `agent.open.before` hook, shared by every step of one opening.
 */

/** The time Paseo gives one `agent.open.before` hook, in milliseconds. */
export const HOOK_BUDGET_MS = 30_000;

/** Returns the time at which a hook's budget runs out, in epoch milliseconds. */
export function hookDeadlineFrom(now = Date.now()): number {
  return now + HOOK_BUDGET_MS;
}
