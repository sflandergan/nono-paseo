import { OPENCODE_PACK } from "./opencode-profile.ts";

/** The plugin's macOS-only profile for Playwright's Chromium browsers; this module performs no I/O. */

export const OPENCODE_PLAYWRIGHT_PROFILE = {
  meta: {
    name: "opencode-playwright",
    description:
      "The official OpenCode profile plus permission to launch Playwright's Chromium browsers on macOS. WebKit is not covered.",
  },
  extends: [OPENCODE_PACK],
  unsafe_macos_seatbelt_rules: [
    '(allow mach-register (global-name-regex #"^(org\\.chromium\\.Chromium|com\\.google\\.chrome\\.for\\.testing)\\.MachPortRendezvousServer\\.[0-9]+$"))',
  ],
} as const;
