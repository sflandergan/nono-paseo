import assert from "node:assert/strict";
import test from "node:test";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";

/** The OpenCode Playwright profile's inheritance and narrowly scoped Mach registration rule. */

test("the OpenCode Playwright profile adds a single rule to the official OpenCode profile", () => {
  assert.equal(OPENCODE_PLAYWRIGHT_PROFILE.meta.name, "opencode-playwright");
  assert.deepEqual(OPENCODE_PLAYWRIGHT_PROFILE.extends, [OPENCODE_PACK]);
  assert.equal(OPENCODE_PLAYWRIGHT_PROFILE.unsafe_macos_seatbelt_rules.length, 1);
  assert.deepEqual(Object.keys(OPENCODE_PLAYWRIGHT_PROFILE).sort(), [
    "extends",
    "meta",
    "unsafe_macos_seatbelt_rules",
  ]);
  // nono rejects a profile with unknown fields, so the name and description belong in `meta`.
  assert.deepEqual(Object.keys(OPENCODE_PLAYWRIGHT_PROFILE.meta).sort(), ["description", "name"]);
});

function allowedServiceNames(): RegExp {
  const [rule] = OPENCODE_PLAYWRIGHT_PROFILE.unsafe_macos_seatbelt_rules;
  const pattern = /^\(allow mach-register \(global-name-regex #"([^"]+)"\)\)$/.exec(rule);
  assert.ok(pattern, "the rule allows registering service names that match one pattern");
  return new RegExp(pattern[1]);
}

test("Playwright's Chromium and Chrome for Testing may register their Mach services", () => {
  for (const name of [
    "org.chromium.Chromium.MachPortRendezvousServer.66587",
    "com.google.chrome.for.testing.MachPortRendezvousServer.42",
  ]) {
    assert.match(name, allowedServiceNames());
  }
});

test("the user's everyday Google Chrome and malformed service names stay blocked", () => {
  for (const name of [
    "com.google.Chrome.MachPortRendezvousServer.66587",
    "org.chromium.Chromium.MachPortRendezvousServer.",
    "org.chromium.Chromium.MachPortRendezvousServer.pid",
    "prefix.org.chromium.Chromium.MachPortRendezvousServer.66587",
    "org.chromium.Chromium.MachPortRendezvousServer.66587.suffix",
  ]) {
    assert.doesNotMatch(name, allowedServiceNames());
  }
});
