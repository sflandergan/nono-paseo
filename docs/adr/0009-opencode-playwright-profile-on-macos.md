# ADR 0009 — Apply an OpenCode Playwright profile on macOS

Status: Accepted 2026-12-23.

## Context

Issue #48: Playwright's Chromium cannot launch inside the sandbox on macOS. Chromium registers a
Mach service named after its bundle and process ID, and nono's Seatbelt policy denies registering
services. `nono run` has no flag for this; only a profile can carry it, through
`unsafe_macos_seatbelt_rules`.

## Decision

On macOS only, every launch of a supported provider applies the plugin's OpenCode Playwright
profile. It extends `nolabs-ai/opencode` and adds one rule that allows registering
`org.chromium.Chromium.MachPortRendezvousServer.<pid>` and
`com.google.chrome.for.testing.MachPortRendezvousServer.<pid>`.

The plugin writes the profile to `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json` on every
macOS opening and passes that path as `--profile`. If the file cannot be written, the plugin logs a
warning and applies the official profile. Other platforms always apply the official profile.

Rejected alternatives:

- **Shipping the profile in `dist/`.** An agent working in a checkout the plugin is installed from
  could edit it and widen its next sandbox.
- **A named profile in nono's user configuration, added with `--extends`.** The plugin would write
  into configuration the user owns, with possible name collisions and leftovers.
- **Allowing every Mach service name, or every Chromium-based browser.** This is wider than
  Playwright needs and would include the names of the user's everyday browser.
- **Allowing IOKit access.** Only screenshots in the full Chrome for Testing build needed it in
  testing, and `--disable-gpu` avoids it.
- **Waiting for nono.** The upstream issue (nolabs-ai/nono#1019) is open without a date.

## Consequences

- Playwright's default headless Chromium works without project changes. The full Chrome for Testing
  build needs `--disable-gpu` for screenshots.
- Chromium must run without its own sandbox, which Playwright does by default. nono's sandbox still
  contains it.
- **Accepted:** an agent can claim one of the allowed service names and disrupt a Playwright browser
  the user runs outside the sandbox.
- The plugin now owns a profile that depends on a raw Seatbelt rule. A change to Chromium's service
  names or to nono's support for raw rules can break browser launches; the Linux integration suite
  cannot detect that.
- Google Chrome, other Chromium-based applications, and Playwright's WebKit stay unsupported.
