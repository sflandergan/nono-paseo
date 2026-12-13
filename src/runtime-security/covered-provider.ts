import type { PluginSessionOpenRequest } from "@getpaseo/plugin/server";

/** The built-in provider whose launches this plugin covers. */
export const OPENCODE_PROVIDER = "opencode";

/**
 * Whether an opening targets the provider this plugin covers.
 *
 * Provider identifiers are matched exactly; a provider whose ID merely resembles the covered
 * provider is not changed.
 */
export function isCoveredOpening(request: Pick<PluginSessionOpenRequest, "provider">): boolean {
  return request.provider === OPENCODE_PROVIDER;
}
