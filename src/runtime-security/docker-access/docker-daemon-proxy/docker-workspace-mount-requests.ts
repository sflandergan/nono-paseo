import { describeError } from "../../error-description.ts";
import { daemonUsesSelinux } from "../docker-daemon-selinux.ts";
import { dockerWorkspaceVolumeFor } from "../docker-workspace-mounts/docker-workspace-volume.ts";
import { provisionMounts } from "../docker-workspace-mounts/docker-workspace-volume-provisioning.ts";
import { resolveHostBindSources } from "../docker-workspace-mounts/resolve-host-bind-sources.ts";
import { workspaceDirectoryRefusal } from "../docker-workspace-mounts/workspace-directory-check.ts";
import { deny, type Allow } from "../request-policy/docker-policy-decision.ts";
import type { DockerRequest, DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import { redactVolumeText } from "../request-policy/docker-workspace-volume-redaction.ts";
import type { ResolvedDockerObjects } from "../request-policy/resolved-docker-objects.ts";
import type { DockerProxyContext } from "./docker-proxy-context.ts";
import { deniedReply, type ProxyErrorReply } from "./proxy-error-reply.ts";

/**
 * What the Docker daemon proxy does for Docker workspace mounts around the request policy: answers
 * for host bind sources before it judges, and guards and provisions the volume after it allows.
 */

/** The daemon's answers completed for host bind mounts, or the refusal to send. */
export type HostBindAnswers =
  | { readonly kind: "resolved"; readonly dockerObjects: ResolvedDockerObjects }
  | { readonly kind: "refused"; readonly reply: ProxyErrorReply };

/** The daemon's answers completed with the host bind sources and SELinux, or the refusal. */
export async function resolveHostBindAnswers(
  request: DockerRequest,
  resolved: ResolvedDockerObjects,
  context: DockerProxyContext,
): Promise<HostBindAnswers> {
  const sources = await resolveHostBindSources(request.references.hostBindSources, context.objects);
  if (sources.kind === "refused") {
    const reason = `host bind mount "${sources.source}" is not allowed: ${sources.reason}`;
    return { kind: "refused", reply: deniedReply(deny(reason, "forbidden")) };
  }
  const selinux = request.references.selinuxRelabel
    ? await daemonUsesSelinux(context.daemon)
    : null;
  return {
    kind: "resolved",
    dockerObjects: {
      ...resolved,
      hostBindSource: (source) => sources.resolutions.get(source) ?? null,
      daemonReportsSelinux: () => selinux,
    },
  };
}

/**
 * Refuses a request that would make the daemon open the Docker workspace volume when the workspace
 * directory it is bound to may not be opened; `null` lets the request continue.
 */
export async function refuseChangedWorkspace(
  matched: DockerRouteMatch,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (matched.policy.opensVolumes !== true || context.objects.dockerWorkspaceVolume() === null) {
    return null;
  }
  const refusal = await workspaceDirectoryRefusal(context.objects);
  return refusal === null ? null : deniedReply(deny(refusal, "forbidden"));
}

/**
 * Creates the missing directories and the Docker workspace volume an allowed container create
 * needs; `null` when they exist or the request needs none.
 */
export async function provisionRequestedMounts(
  allowed: Allow,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (allowed.dockerWorkspaceMounts === undefined) return null;
  try {
    await provisionMounts(context.daemon, context.objects, allowed.dockerWorkspaceMounts);
    return null;
  } catch (error) {
    return provisioningFailureReply(error, context);
  }
}

/** Hides the volume by its derived name, because the failure can precede recording it. */
function provisioningFailureReply(error: unknown, context: DockerProxyContext): ProxyErrorReply {
  const described = `nono-paseo: could not prepare the Docker workspace mount: ${describeError(error)}`;
  const identity = context.objects.workspaceDirectoryIdentity();
  const message =
    identity === null
      ? described
      : redactVolumeText(
          described,
          dockerWorkspaceVolumeFor(context.objects.agentId, identity.realPath),
        );
  context.logger.warn(message);
  return { kind: "error", status: 500, message };
}
