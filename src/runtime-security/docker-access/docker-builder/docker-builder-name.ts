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
