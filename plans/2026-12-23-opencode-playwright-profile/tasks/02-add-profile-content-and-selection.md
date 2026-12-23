# Task 02 — Add profile content and selection

**Objective:** Define the exact OpenCode Playwright profile, atomically maintain its shared file, select it only for macOS, and fall back to the official pack with one path-specific warning.

**Files:**
- Create: `src/runtime-security/plugin-logger.ts` (rename from `src/runtime-security/docker-access/docker-access-logger.ts`)
- Create: `src/runtime-security/profile-application/opencode-profile.ts`
- Create: `src/runtime-security/profile-application/opencode-playwright-profile.ts`
- Create: `src/runtime-security/profile-application/opencode-playwright-profile-file.ts`
- Create: `src/runtime-security/profile-application/select-opencode-profile.ts`
- Create: `test/runtime-security/profile-application/opencode-playwright-profile.test.ts`
- Create: `test/runtime-security/profile-application/select-opencode-profile.test.ts`
- Modify: `src/runtime-security/profile-application/file-path.ts`
- Modify: `src/runtime-security/profile-application/nono.ts` (only the moved `OPENCODE_PACK` import)
- Modify: `src/runtime-security/profile-application/nono-directory-access.ts` (only the moved `OPENCODE_PACK` import)
- Modify: `src/index.server.ts` and every logger importer listed in Step 5
- Test: the two new files above

**Dependencies:** Task 01's `atomicFilePath` and `writeFileAtomically`.

**Interfaces:**
- Consumes: `DirectoryPath`, `FilePath`, `resolveFilePath`, `AbsolutePath`, `atomicFilePath`, and `writeFileAtomically`.
- Produces:
  - `OPENCODE_PACK = "nolabs-ai/opencode" as const`.
  - `type OpenCodeProfile = typeof OPENCODE_PACK | FilePath`.
  - `OPENCODE_PLAYWRIGHT_PROFILE` — pure JSON-compatible profile value with exactly one Seatbelt rule.
  - `openCodePlaywrightProfilePath(paseoHome: DirectoryPath): AbsolutePath`.
  - `writeOpenCodePlaywrightProfile(paseoHome: DirectoryPath): Promise<FilePath>`.
  - `selectOpenCodeProfile(paseoHome: DirectoryPath, logger: PluginLogger, platform?: NodeJS.Platform): Promise<OpenCodeProfile>` — `platform` defaults to `process.platform` and exists as the unit-test seam.
  - `PluginLogger { warn(message: string): void }`.
  - `FileRole` includes `"OpenCode Playwright profile"`.

## Constraints

- `selectOpenCodeProfile` is the only platform/profile choice. Non-`darwin` platforms return `OPENCODE_PACK` without touching the filesystem.
- The profile file is `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`, rewritten on every macOS selection. The writer neither grants access nor participates in archive cleanup.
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

test("opencode-playwright extends nolabs-ai/opencode and contains exactly one unsafe macOS Seatbelt rule", () => {
  assert.equal(OPENCODE_PLAYWRIGHT_PROFILE.name, "opencode-playwright");
  assert.deepEqual(OPENCODE_PLAYWRIGHT_PROFILE.extends, [OPENCODE_PACK]);
  assert.equal(OPENCODE_PLAYWRIGHT_PROFILE.unsafe_macos_seatbelt_rules.length, 1);
  assert.deepEqual(Object.keys(OPENCODE_PLAYWRIGHT_PROFILE).sort(), [
    "description",
    "extends",
    "name",
    "unsafe_macos_seatbelt_rules",
  ]);
  assert.match(OPENCODE_PLAYWRIGHT_PROFILE.description, /official OpenCode profile.*macOS/);
  assert.match(OPENCODE_PLAYWRIGHT_PROFILE.description, /WebKit is not covered/);
});

test("the Mach rule accepts Chromium and Chrome for Testing process IDs but rejects everyday Chrome, missing or non-numeric IDs, and surrounding text", () => {
  const rule = OPENCODE_PLAYWRIGHT_PROFILE.unsafe_macos_seatbelt_rules[0];
  const match = /global-name-regex #"([^"]+)"/.exec(rule);
  assert.ok(match, "the Seatbelt rule contains a global-name-regex");
  const serviceName = new RegExp(match[1]);

  for (const name of [
    "org.chromium.Chromium.MachPortRendezvousServer.66587",
    "com.google.chrome.for.testing.MachPortRendezvousServer.42",
  ]) {
    assert.equal(serviceName.test(name), true, name);
  }
  for (const name of [
    "com.google.Chrome.MachPortRendezvousServer.66587",
    "org.chromium.Chromium.MachPortRendezvousServer.",
    "org.chromium.Chromium.MachPortRendezvousServer.pid",
    "prefix org.chromium.Chromium.MachPortRendezvousServer.66587",
    "org.chromium.Chromium.MachPortRendezvousServer.66587 suffix",
  ]) {
    assert.equal(serviceName.test(name), false, name);
  }
});
```

- [ ] **Step 2: Write failing selection, repair, concurrency, mode, and fallback tests**

Create `test/runtime-security/profile-application/select-opencode-profile.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { resolveDirectoryPath, type DirectoryPath } from "../../../src/runtime-security/profile-application/directory-path.ts";
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";
import { openCodePlaywrightProfilePath } from "../../../src/runtime-security/profile-application/opencode-playwright-profile-file.ts";
import { selectOpenCodeProfile } from "../../../src/runtime-security/profile-application/select-opencode-profile.ts";

/** Platform selection and atomic maintenance of the shared OpenCode Playwright profile. */

interface SelectionFixture {
  readonly paseoHome: DirectoryPath;
  readonly warnings: string[];
}

async function createFixture(t: TestContext): Promise<SelectionFixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "opencode-profile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    paseoHome: await resolveDirectoryPath(root, "Paseo home directory"),
    warnings: [],
  };
}

function loggerFor(fixture: SelectionFixture) {
  return { warn: (message: string) => fixture.warnings.push(message) };
}

test("a macOS selection writes the complete opencode-playwright.json in a mode 0700 directory with mode 0600", async (t) => {
  const fixture = await createFixture(t);
  const profilePath = openCodePlaywrightProfilePath(fixture.paseoHome);

  const selected = await selectOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.equal(selected, profilePath);
  assert.deepEqual(JSON.parse(await readFile(profilePath, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
  assert.equal((await stat(profilePath)).mode & 0o777, 0o600);
  assert.equal((await stat(join(profilePath, ".."))).mode & 0o777, 0o700);
  assert.deepEqual(fixture.warnings, []);
});

test("Linux, Windows, and FreeBSD selections use nolabs-ai/opencode and write no profile file", async (t) => {
  const fixture = await createFixture(t);
  const profilePath = openCodePlaywrightProfilePath(fixture.paseoHome);

  for (const platform of ["linux", "win32", "freebsd"] as const) {
    assert.equal(
      await selectOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), platform),
      OPENCODE_PACK,
    );
  }
  await assert.rejects(stat(profilePath), { code: "ENOENT" });
  assert.deepEqual(fixture.warnings, []);
});

test("eight concurrent macOS selections replace an edited profile with complete JSON and leave no temporary files", async (t) => {
  const fixture = await createFixture(t);
  const profilePath = openCodePlaywrightProfilePath(fixture.paseoHome);
  await selectOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");
  await writeFile(profilePath, '{"edited":true}\n', "utf8");

  const selected = await Promise.all(
    Array.from({ length: 8 }, () =>
      selectOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin"),
    ),
  );

  assert.deepEqual(selected, Array.from({ length: 8 }, () => profilePath));
  assert.deepEqual(JSON.parse(await readFile(profilePath, "utf8")), OPENCODE_PLAYWRIGHT_PROFILE);
  assert.deepEqual(await readdir(join(profilePath, "..")), ["opencode-playwright.json"]);
  assert.deepEqual(fixture.warnings, []);
});

test("a macOS profile write blocked by a regular nono-paseo file warns once with the path and ENOTDIR cause and selects nolabs-ai/opencode", async (t) => {
  const fixture = await createFixture(t);
  const profilePath = openCodePlaywrightProfilePath(fixture.paseoHome);
  await writeFile(join(fixture.paseoHome, "nono-paseo"), "not a directory", "utf8");

  const selected = await selectOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "darwin");

  assert.equal(selected, OPENCODE_PACK);
  assert.equal(fixture.warnings.length, 1);
  assert.ok(fixture.warnings[0]?.includes(profilePath));
  assert.match(fixture.warnings[0] ?? "", /ENOTDIR|not a directory/);
  assert.ok(fixture.warnings[0]?.startsWith("nono-paseo:"));
});
```

Use Prettier rather than manually wrapping the long imports.

- [ ] **Step 3: Run both new test files and verify they fail**

```bash
node --test test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/select-opencode-profile.test.ts
```

Expected: FAIL because the four profile modules do not exist.

- [ ] **Step 4: Implement the profile value, file writer, and sole platform selector**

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
import { join } from "node:path";
import type { AbsolutePath } from "../absolute-path.ts";
import { atomicFilePath, writeFileAtomically } from "../atomic-file.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { type FilePath, resolveFilePath } from "./file-path.ts";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "./opencode-playwright-profile.ts";

/** Maintains the shared OpenCode Playwright profile beneath the trusted Paseo home. */

/** The deterministic shared destination; it is not agent-specific and receives no launch grant. */
export function openCodePlaywrightProfilePath(paseoHome: DirectoryPath): AbsolutePath {
  return atomicFilePath(
    join(paseoHome, "nono-paseo", "profiles", "opencode-playwright.json"),
  );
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

Create `src/runtime-security/profile-application/select-opencode-profile.ts`:

```ts
import { describeError } from "../error-description.ts";
import type { PluginLogger } from "../plugin-logger.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { OPENCODE_PACK, type OpenCodeProfile } from "./opencode-profile.ts";
import {
  openCodePlaywrightProfilePath,
  writeOpenCodePlaywrightProfile,
} from "./opencode-playwright-profile-file.ts";

/** Chooses the launch profile for the current platform and contains profile-file failures. */

/**
 * Uses the OpenCode Playwright profile only on macOS. If its file cannot be written or resolved,
 * reports one warning naming the path and cause and keeps the opening sandboxed with the official
 * pack; all other platforms return the official pack without touching the profile file.
 */
export async function selectOpenCodeProfile(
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
node --test test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/select-opencode-profile.test.ts
node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/file-path.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
node --test test/runtime-security/docker-access/agent-docker-objects-file.test.ts test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
```

Expected: all tests PASS and typecheck exits 0. In particular, the existing launch vector still names `nolabs-ai/opencode` because Task 03 has not yet threaded selection.

- [ ] **Step 7: Format, re-run focused verification, and commit**

```bash
pnpm run format
node --test test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/select-opencode-profile.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/file-path.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts test/runtime-security/docker-access/agent-docker-objects-file.test.ts test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
git add src/index.server.ts src/runtime-security/plugin-logger.ts src/runtime-security/profile-application/opencode-profile.ts src/runtime-security/profile-application/opencode-playwright-profile.ts src/runtime-security/profile-application/opencode-playwright-profile-file.ts src/runtime-security/profile-application/select-opencode-profile.ts src/runtime-security/profile-application/file-path.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/nono-directory-access.ts src/runtime-security/docker-access test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/select-opencode-profile.test.ts
git diff --cached --check
git commit -m "feat: select the OpenCode Playwright profile on macOS (#48)"
```

Expected: no old `docker-access-logger` path or `DockerAccessLogger` symbol remains, the cached diff contains only this task's changes, and all focused checks pass.
