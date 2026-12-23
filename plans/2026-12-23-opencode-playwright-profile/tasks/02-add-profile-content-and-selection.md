# Task 02 — Add profile content and selection

**Objective:** Define the exact OpenCode Playwright profile, and prepare the profile for an opening: on macOS write the shared file and use it, falling back to the official pack with one warning; elsewhere use the official pack.

**Files:**
- Create: `src/runtime-security/plugin-logger.ts` (rename from `src/runtime-security/docker-access/docker-access-logger.ts`)
- Create: `src/runtime-security/profile-application/opencode-profile.ts`
- Create: `src/runtime-security/profile-application/opencode-playwright-profile.ts`
- Create: `src/runtime-security/profile-application/opencode-playwright-profile-file.ts`
- Create: `src/runtime-security/profile-application/prepare-opencode-profile.ts`
- Create: `test/runtime-security/profile-application/opencode-playwright-profile.test.ts`
- Create: `test/runtime-security/profile-application/prepare-opencode-profile.test.ts`
- Modify: `src/runtime-security/profile-application/file-path.ts`
- Modify: `src/runtime-security/profile-application/nono.ts` (only the moved `OPENCODE_PACK` import)
- Modify: `src/runtime-security/profile-application/nono-directory-access.ts` (only the moved `OPENCODE_PACK` import)
- Modify: `src/index.server.ts` and every logger importer listed in Step 5
- Test: the two new files above

**Dependencies:** Task 01's `joinAbsolutePath` (`absolute-path.ts`) and `writeFileAtomically` (`atomic-file.ts`).

**Interfaces:**
- Consumes: `DirectoryPath`, `FilePath`, `resolveFilePath`, `AbsolutePath`, `joinAbsolutePath`, and `writeFileAtomically`.
- Produces:
  - `OPENCODE_PACK = "nolabs-ai/opencode" as const`.
  - `type OpenCodeProfile = typeof OPENCODE_PACK | FilePath`.
  - `OPENCODE_PLAYWRIGHT_PROFILE` — pure JSON-compatible profile value with exactly one Seatbelt rule.
  - `openCodePlaywrightProfilePath(paseoHome: DirectoryPath): AbsolutePath`.
  - `writeOpenCodePlaywrightProfile(paseoHome: DirectoryPath): Promise<FilePath>`.
  - `prepareOpenCodeProfile(paseoHome: DirectoryPath, logger: PluginLogger, platform?: NodeJS.Platform): Promise<OpenCodeProfile>` — on macOS writes the profile file and returns its path; `platform` defaults to `process.platform` and exists so tests can cover both platforms.
  - `PluginLogger { warn(message: string): void }`.
  - `FileRole` includes `"OpenCode Playwright profile"`.

## Constraints

- `prepareOpenCodeProfile` is the only platform/profile choice. It writes the file because nono reads `--profile` from disk, and rewriting on every opening repairs a stale or edited copy. Non-`darwin` platforms return `OPENCODE_PACK` without touching the filesystem.
- The profile file is `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`, rewritten on every macOS opening. The writer neither grants access nor participates in archive cleanup.
- The profile description must say it is the official OpenCode profile plus permission to launch Playwright's Chromium browsers on macOS, and that WebKit is not covered.
- Fallback catches both write and `resolveFilePath` failures, emits exactly one warning naming the deterministic path and cause, and returns `OPENCODE_PACK`.
- Do not add launch threading yet; that is Task 03.

- [ ] **Step 1: Write the failing pure-profile tests**

Create `test/runtime-security/profile-application/opencode-playwright-profile.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";

/** The OpenCode Playwright profile's inheritance and narrowly scoped Mach registration rule. */

test("the OpenCode Playwright profile adds a single rule to the official OpenCode profile", () => {
  assert.equal(OPENCODE_PLAYWRIGHT_PROFILE.name, "opencode-playwright");
  assert.deepEqual(OPENCODE_PLAYWRIGHT_PROFILE.extends, [OPENCODE_PACK]);
  assert.equal(OPENCODE_PLAYWRIGHT_PROFILE.unsafe_macos_seatbelt_rules.length, 1);
  assert.deepEqual(Object.keys(OPENCODE_PLAYWRIGHT_PROFILE).sort(), [
    "description",
    "extends",
    "name",
    "unsafe_macos_seatbelt_rules",
  ]);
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
```

- [ ] **Step 2: Write failing tests for preparing the profile on each platform**

Create `test/runtime-security/profile-application/prepare-opencode-profile.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { resolveDirectoryPath, type DirectoryPath } from "../../../src/runtime-security/profile-application/directory-path.ts";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";
import { openCodePlaywrightProfilePath } from "../../../src/runtime-security/profile-application/opencode-playwright-profile-file.ts";
import { prepareOpenCodeProfile } from "../../../src/runtime-security/profile-application/prepare-opencode-profile.ts";

/** The profile an opening uses on each platform, and the shared file written for macOS. */

interface ProfileFixture {
  readonly paseoHome: DirectoryPath;
  readonly warnings: string[];
}

async function createFixture(t: TestContext): Promise<ProfileFixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "opencode-profile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    paseoHome: await resolveDirectoryPath(root, "Paseo home directory"),
    warnings: [],
  };
}

function loggerFor(fixture: ProfileFixture) {
  return { warn: (message: string) => fixture.warnings.push(message) };
}

test("an opening on macOS uses a file that holds the OpenCode Playwright profile", async (t) => {
  const fixture = await createFixture(t);

  const profile = await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.equal(profile, openCodePlaywrightProfilePath(fixture.paseoHome));
  assert.deepEqual(JSON.parse(await readFile(profile, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
  assert.deepEqual(fixture.warnings, []);
});

test("an edited OpenCode Playwright profile is restored by the next opening on macOS", async (t) => {
  const fixture = await createFixture(t);
  const file = openCodePlaywrightProfilePath(fixture.paseoHome);
  await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");
  await writeFile(file, '{"edited":true}', "utf8");

  await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
});

test("an opening on Linux uses the official OpenCode profile and writes no profile file", async (t) => {
  const fixture = await createFixture(t);

  const profile = await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "linux");

  assert.equal(profile, OPENCODE_PACK);
  await assert.rejects(stat(openCodePlaywrightProfilePath(fixture.paseoHome)), { code: "ENOENT" });
});

test("an opening on macOS that cannot write the profile file warns once with the path and cause and uses the official OpenCode profile", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(join(fixture.paseoHome, "nono-paseo"), "a file blocks the directory", "utf8");

  const profile = await prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.equal(profile, OPENCODE_PACK);
  assert.equal(fixture.warnings.length, 1);
  assert.ok(fixture.warnings[0]?.includes(openCodePlaywrightProfilePath(fixture.paseoHome)));
  assert.match(fixture.warnings[0] ?? "", /ENOTDIR|EEXIST/);
});
```

File modes, failed-write cleanup, and concurrent writes are covered by Task 01's writer tests; do not repeat them here. Use Prettier rather than manually wrapping the long imports.

- [ ] **Step 3: Run both new test files and verify they fail**

```bash
node --test test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/prepare-opencode-profile.test.ts
```

Expected: FAIL because the four profile modules do not exist.

- [ ] **Step 4: Implement the profile value, file writer, and profile preparation**

Create `src/runtime-security/profile-application/opencode-profile.ts`:

```ts
import type { FilePath } from "./file-path.ts";

/** The profiles a supported-provider launch can apply. */

export const OPENCODE_PACK = "nolabs-ai/opencode" as const;

/** The official pack name or the canonical path of the plugin's OpenCode Playwright profile. */
export type OpenCodeProfile = typeof OPENCODE_PACK | FilePath;
```

Create `src/runtime-security/profile-application/opencode-playwright-profile.ts`:

```ts
import { OPENCODE_PACK } from "./opencode-profile.ts";

/** The plugin's macOS-only profile for Playwright's Chromium browsers; this module performs no I/O. */

export const OPENCODE_PLAYWRIGHT_PROFILE = {
  name: "opencode-playwright",
  description:
    "The official OpenCode profile plus permission to launch Playwright's Chromium browsers on macOS. WebKit is not covered.",
  extends: [OPENCODE_PACK],
  unsafe_macos_seatbelt_rules: [
    '(allow mach-register (global-name-regex #"^(org\\.chromium\\.Chromium|com\\.google\\.chrome\\.for\\.testing)\\.MachPortRendezvousServer\\.[0-9]+$"))',
  ],
} as const;
```

Create `src/runtime-security/profile-application/opencode-playwright-profile-file.ts`:

```ts
import { type AbsolutePath, joinAbsolutePath } from "../absolute-path.ts";
import { writeFileAtomically } from "../atomic-file.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { type FilePath, resolveFilePath } from "./file-path.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "./opencode-playwright-profile.ts";

/** Maintains the shared OpenCode Playwright profile beneath the trusted Paseo home. */

/** The deterministic shared destination; it is not agent-specific and receives no launch grant. */
export function openCodePlaywrightProfilePath(paseoHome: DirectoryPath): AbsolutePath {
  return joinAbsolutePath(paseoHome, "nono-paseo", "profiles", "opencode-playwright.json");
}

/** Rewrites stale or edited content atomically and validates the resulting canonical file path. */
export async function writeOpenCodePlaywrightProfile(
  paseoHome: DirectoryPath,
): Promise<FilePath> {
  const path = openCodePlaywrightProfilePath(paseoHome);
  await writeFileAtomically(path, `${JSON.stringify(OPENCODE_PLAYWRIGHT_PROFILE, null, 2)}\n`);
  return resolveFilePath(path, "OpenCode Playwright profile");
}
```

Create `src/runtime-security/profile-application/prepare-opencode-profile.ts`:

```ts
import { describeError } from "../error-description.ts";
import type { PluginLogger } from "../plugin-logger.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { OPENCODE_PACK, type OpenCodeProfile } from "./opencode-profile.ts";
import {
  openCodePlaywrightProfilePath,
  writeOpenCodePlaywrightProfile,
} from "./opencode-playwright-profile-file.ts";

/** Prepares the profile an opening's launch applies on the current platform. */

/**
 * On macOS, rewrites the OpenCode Playwright profile's file, because nono reads the profile from
 * disk, and returns its path. If that fails, warns once with the path and cause and returns the
 * official pack, so the launch stays sandboxed. Other platforms use the official pack and write
 * nothing.
 */
export async function prepareOpenCodeProfile(
  paseoHome: DirectoryPath,
  logger: PluginLogger,
  platform: NodeJS.Platform = process.platform,
): Promise<OpenCodeProfile> {
  if (platform !== "darwin") return OPENCODE_PACK;
  const path = openCodePlaywrightProfilePath(paseoHome);
  try {
    return await writeOpenCodePlaywrightProfile(paseoHome);
  } catch (error) {
    logger.warn(
      `nono-paseo: could not write or resolve the OpenCode Playwright profile "${path}": ${describeError(error)}; using the official OpenCode profile "${OPENCODE_PACK}" instead`,
    );
    return OPENCODE_PACK;
  }
}
```

Node's installed types provide the global `NodeJS.Platform`; no Node type import is needed.

In `src/runtime-security/profile-application/file-path.ts`, change `FileRole` to:

```ts
export type FileRole = "Docker CLI plugin" | "nono executable" | "OpenCode Playwright profile";
```

In `nono.ts`, delete its exported `OPENCODE_PACK` declaration and add:

```ts
import { OPENCODE_PACK } from "./opencode-profile.ts";
```

In `nono-directory-access.ts`, replace the `OPENCODE_PACK` import from `./nono.ts` with the same import from `./opencode-profile.ts`. Task 03 removes this dependency entirely.

- [ ] **Step 5: Rename the shared logger mechanically**

Run:

```bash
git mv src/runtime-security/docker-access/docker-access-logger.ts src/runtime-security/plugin-logger.ts
```

Make `src/runtime-security/plugin-logger.ts` exactly:

```ts
/**
 * The minimal logger the plugin uses for recoverable failures. Callers include the operation and
 * target in each message and prefix it with `nono-paseo:`; credentials are never logged.
 */
export interface PluginLogger {
  warn(message: string): void;
}
```

Rename `DockerAccessLogger` to `PluginLogger` in every importer and update only its import path:

- `src/index.server.ts`: import from `./runtime-security/plugin-logger.ts` and type `consoleLogger` as `PluginLogger`.
- Direct Docker-access modules use `../plugin-logger.ts`: `agent-proxy-registry.ts`, `agent-docker-objects-file.ts`, `archived-agent-clean-up.ts`, `agent-docker-objects-removal.ts`, `docker-daemon-socket.ts`, `docker-access.ts`, and `docker-client-configuration.ts`.
- One-level nested Docker-access modules use `../../plugin-logger.ts`: `docker-daemon-proxy/docker-daemon-proxy.ts`, `docker-daemon-proxy/docker-proxy-context.ts`, `docker-daemon-proxy/proxy-error-reply.ts`, `docker-builder/docker-builders.ts`, `docker-builder/docker-builder-idle-watchdog.ts`, and `docker-builder/buildx-builder-definition.ts`.

For example, a direct Docker-access importer becomes:

```ts
import type { PluginLogger } from "../plugin-logger.ts";
```

and each logger field or parameter changes only its type name:

```ts
readonly logger: PluginLogger;
```

No test imports the old named type; structurally compatible `{ warn }` fixtures stay unchanged.

- [ ] **Step 6: Run new and affected regression tests**

```bash
node --test test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/prepare-opencode-profile.test.ts
node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/file-path.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
node --test test/runtime-security/docker-access/agent-docker-objects-file.test.ts test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
```

Expected: all tests PASS and typecheck exits 0. In particular, the existing launch vector still names `nolabs-ai/opencode` because Task 03 does not yet pass the prepared profile to the launch.

- [ ] **Step 7: Format, re-run focused verification, and commit**

```bash
pnpm run format
node --test test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/prepare-opencode-profile.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/file-path.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts test/runtime-security/docker-access/agent-docker-objects-file.test.ts test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
git add src/index.server.ts src/runtime-security/plugin-logger.ts src/runtime-security/profile-application/opencode-profile.ts src/runtime-security/profile-application/opencode-playwright-profile.ts src/runtime-security/profile-application/opencode-playwright-profile-file.ts src/runtime-security/profile-application/prepare-opencode-profile.ts src/runtime-security/profile-application/file-path.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/nono-directory-access.ts src/runtime-security/docker-access test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/prepare-opencode-profile.test.ts
git diff --cached --check
git commit -m "feat: prepare the OpenCode Playwright profile on macOS (#48)"
```

Expected: no old `docker-access-logger` path or `DockerAccessLogger` symbol remains, the cached diff contains only this task's changes, and all focused checks pass.
