import type { FilePath } from "./file-path.ts";

/** The profiles a supported-provider launch can apply. */

export const OPENCODE_PACK = "nolabs-ai/opencode" as const;

/** The official pack name or the canonical path of the plugin's OpenCode Playwright profile. */
export type OpenCodeProfile = typeof OPENCODE_PACK | FilePath;
