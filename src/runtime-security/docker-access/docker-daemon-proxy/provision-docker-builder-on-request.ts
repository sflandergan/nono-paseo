import { describeError } from "../../error-description.ts";
import { targetContainerReference } from "../request-policy/docker-route-path.ts";
import type { DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import type { DockerProxyContext } from "./docker-proxy-context.ts";
import type { ProxyErrorReply } from "./proxy-error-reply.ts";

/**
 * Prepares the agent's Docker builder before the request it triggered is decided or forwarded:
 * on buildx's inspect it provisions the builder and makes its Docker image mirror ready, and on a
 * container list it provisions the builder.
 */

/**
 * buildx always inspects the Docker builder's container before connecting and retries while it
 * is missing or stopped, so the inspect is the moment to create or start it and to make its
 * Docker image mirror ready. A container list is the other moment an agent looks for its Docker
 * builder (`docker ps`), so it provisions too; before provisioning the container does not exist
 * and a list legitimately shows nothing.
 *
 * On a container inspect naming the Docker builder, returns the 500 reply when provisioning
 * fails (also logged). On a container list, a provisioning failure is only logged with the same
 * message: a read-only listing must not fail wholesale because builder preparation failed, and
 * the Docker builder row is simply absent until a later provision succeeds. Every other
 * request is untouched. Returns `null` otherwise.
 */
export async function provisionDockerBuilderOnInspectOrList(
  matched: DockerRouteMatch,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (!isProvisioningTrigger(matched, context)) return null;
  try {
    if (isContainerInspect(matched)) await context.dockerBuilder.ensureReadyForBuild();
    else await context.dockerBuilder.provision();
    return null;
  } catch (error) {
    const message = preparationFailureMessage(error);
    context.logger.warn(message);
    return isContainerInspect(matched) ? { kind: "error", status: 500, message } : null;
  }
}

/** Whether the request is a container list, or an inspect naming the agent's Docker builder. */
function isProvisioningTrigger(matched: DockerRouteMatch, context: DockerProxyContext): boolean {
  if (matched.policy.route.name === "container-list") return true;
  if (!isContainerInspect(matched)) return false;
  const reference: string = targetContainerReference(matched);
  return reference === context.dockerBuilder.name;
}

/** Whether the request is a container inspect, which buildx makes before it connects. */
function isContainerInspect(matched: DockerRouteMatch): boolean {
  return matched.policy.route.name === "container-inspect";
}

/** The warning and 500-reply message when the agent's Docker builder cannot be prepared. */
function preparationFailureMessage(error: unknown): string {
  return `nono-paseo: could not prepare the agent's Docker builder: ${describeError(error)}`;
}
