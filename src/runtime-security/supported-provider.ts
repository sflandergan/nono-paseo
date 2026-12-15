import type { PluginSessionOpenRequest } from "@getpaseo/plugin/server";

/** The providers whose agent launches this plugin sandboxes. */

/** The built-in provider whose launches this plugin sandboxes. */
export const OPENCODE_PROVIDER = "opencode";

/**
 * Whether an opening targets a supported provider.
 *
 * Provider identifiers are matched exactly; a provider whose ID merely resembles a supported
 * provider is not changed.
 */
export function isSupportedProvider(request: Pick<PluginSessionOpenRequest, "provider">): boolean {
  return request.provider === OPENCODE_PROVIDER;
}
