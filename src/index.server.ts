import type { PluginServerContribution } from "@getpaseo/plugin/server";
import { applyProfile } from "./runtime-security/profile-application/apply-profile.ts";

/**
 * Paseo server contribution that applies the nono OpenCode profile to covered agent openings.
 * Returns the hook registration cleanup so disabling the plugin removes its contribution.
 */
const contribution: PluginServerContribution = (server) =>
  server.addHook("agent.open.before", (payload, context) =>
    applyProfile(payload.request, context),
  );

export default contribution;
