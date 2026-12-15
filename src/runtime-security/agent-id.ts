/**
 * The Paseo agent identity value object, created only by its validating constructor.
 */

declare const agentIdBrand: unique symbol;

/**
 * A Paseo agent identity: a non-empty string created by `agentIdFrom`.
 *
 * The type records validation only; it does not prove the agent exists. Create it at the hook
 * boundary and when reading the file that keeps an agent's Docker objects, and pass it instead of
 * a raw string so an agent ID cannot be confused with another Docker access identifier.
 */
export type AgentId = string & { readonly [agentIdBrand]: "AgentId" };

/**
 * Validates a Paseo agent ID for use as an `AgentId`.
 *
 * Paseo supplies agent IDs at hook boundaries and in the file that keeps an agent's Docker
 * objects; they must not be empty. Throws for an empty ID, naming the agent identity rather than
 * echoing caller data.
 */
export function agentIdFrom(value: string): AgentId {
  if (value === "") {
    throw new Error("A Paseo agent ID must not be empty.");
  }
  return value as AgentId;
}
