import { createHash } from "node:crypto";
import type { AgentId } from "../agent-id.ts";

/**
 * Derives the stable, file-name-safe key that names one agent's Docker access artifacts.
 */

declare const agentPathKeyBrand: unique symbol;

/**
 * A stable, file-name-safe key naming one agent's Docker access artifacts.
 *
 * Agent IDs can be long or contain characters unsafe in file names; the key is the first 16 hex
 * characters of their SHA-256, so it names the agent's proxy socket, the file that keeps an
 * agent's Docker objects, and generated volume names while keeping proxy socket paths under the
 * macOS limit. Created only by `agentPathKeyFor`.
 */
export type AgentPathKey = string & { readonly [agentPathKeyBrand]: "AgentPathKey" };

const AGENT_PATH_KEY_LENGTH = 16;

/** Returns the first 16 lower-case hex characters of the agent ID's SHA-256. */
export function agentPathKeyFor(agentId: AgentId): AgentPathKey {
  const digest = createHash("sha256").update(agentId, "utf8").digest("hex");
  return digest.slice(0, AGENT_PATH_KEY_LENGTH) as AgentPathKey;
}
