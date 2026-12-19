import { describeError } from "../../error-description.ts";
import { targetContainerReference } from "../request-policy/docker-route-path.ts";
import type { DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import type { DockerProxyContext } from "./docker-request-decision.ts";
import type { ProxyErrorReply } from "./proxy-error-reply.ts";

/**
 * Provisions the agent's Docker builder when buildx inspects it by name.
 */

/**
 * buildx always inspects the Docker builder's container before connecting and retries while it
 * is missing or stopped, so the inspect is the moment to create or start it. Only a container
 * inspect naming the agent's Docker builder triggers provisioning; every other request is
 * untouched.
 *
 * Returns the 500 reply when provisioning fails (also logged), otherwise `null`.
 */
export async function provisionDockerBuilderOnInspect(
  matched: DockerRouteMatch,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (matched.policy.route.name !== "container-inspect") return null;
  const reference: string = targetContainerReference(matched);
  if (reference !== context.dockerBuilder.name) return null;
  try {
    await context.dockerBuilder.provision();
    return null;
  } catch (error) {
    const message = `nono-paseo: could not prepare the agent's Docker builder: ${describeError(error)}`;
    context.logger.warn(message);
    return { kind: "error", status: 500, message };
  }
}
