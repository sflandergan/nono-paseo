# Task 02: Load the OpenCode Playwright profile with real nono

**Objective:** Make the Linux integration suite fail when nono cannot load the generated OpenCode
Playwright profile.

**Finding:** F2. nono rejected a profile with a top-level `name` field, which would have failed every
macOS OpenCode launch. All unit tests passed, because none of them runs real nono.

**Files:**
- Create: `test/integration/scenarios/opencode-playwright-profile.ts`
- Modify: `test/integration/profile-application.test.ts`
- Test: `test/integration/profile-application.test.ts` through `pnpm test:integration`

**Dependencies:** None. Docker must be available.

**Interfaces:**
- Consumes: `OPENCODE_PLAYWRIGHT_PROFILE` from
  `src/runtime-security/profile-application/opencode-playwright-profile.ts`; `execInContainer`,
  `writeContainerFile`, and `removeContainerPathQuietly` from
  `test/integration/support/commands.ts`.
- Produces: `scenarioOpenCodePlaywrightProfile(environment: Environment): Promise<void>`.

## Constraints

- Change no production code and no fixture launch arguments.
- Write the file to `/tmp` in the container, never below the Paseo home: another step asserts that a
  Linux opening writes no profile there.
- The step proves that nono loads the profile and the official pack it extends. It does not prove
  that Chromium starts on macOS; do not claim that in names or comments.
- nono 0.83.0 on Linux, the version the suite pins, accepts `unsafe_macos_seatbelt_rules`: in a
  disposable container it loaded the current profile (exit 0) and rejected the same profile with a
  top-level `name` (exit 1). If nono rejects the rule field anyway, stop and report the exact error
  to the user. Do not remove the rule from the tested profile, accept the error, or skip the step.
- Linux does not enforce the rule, and the step is not shown to catch invalid syntax inside it. The
  manual run on a Mac still covers both.

- [x] **Step 1: Add the scenario with a profile that nono must reject**

Create `test/integration/scenarios/opencode-playwright-profile.ts`. The extra top-level `name`
temporarily recreates the original bug, to show that the step detects it:

```ts
import assert from "node:assert/strict";
import { OPENCODE_PLAYWRIGHT_PROFILE } from "../../../src/runtime-security/profile-application/opencode-playwright-profile.ts";
import {
  execInContainer,
  removeContainerPathQuietly,
  writeContainerFile,
} from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";

const PROFILE_FILE = "/tmp/opencode-playwright-profile.json";

/**
 * Confirms that nono can load the macOS-only OpenCode Playwright profile from a file. Linux does
 * not enforce its Seatbelt rule, so this does not show that a browser starts on macOS.
 */
export async function scenarioOpenCodePlaywrightProfile(environment: Environment): Promise<void> {
  const { container } = environment;
  try {
    await writeContainerFile(
      container,
      PROFILE_FILE,
      JSON.stringify({ name: "opencode-playwright", ...OPENCODE_PLAYWRIGHT_PROFILE }),
    );
    const shown = await execInContainer(container, [
      "nono",
      "profile",
      "show",
      PROFILE_FILE,
      "--format",
      "manifest",
    ]);
    assert.equal(
      shown.exitCode,
      0,
      `nono cannot load the OpenCode Playwright profile: ${shown.stderr}`,
    );
  } finally {
    await removeContainerPathQuietly(container, PROFILE_FILE);
  }
}
```

In `test/integration/profile-application.test.ts`, import it after the `scenarioNonoServer` import:

```ts
import { scenarioOpenCodePlaywrightProfile } from "./scenarios/opencode-playwright-profile.ts";
```

Add this step directly after the step that calls `scenarioNonoServer`:

```ts
  await runStep(t, "nono loads the OpenCode Playwright profile written for macOS agents", () =>
    scenarioOpenCodePlaywrightProfile(environment),
  );
```

- [x] **Step 2: See the step fail for the right reason**

```bash
pnpm build
pnpm test:integration
```

Expected: the build exits 0. The integration suite fails in the new step, and the message contains
nono's ``unknown field `name` `` error.

- If the error names `unsafe_macos_seatbelt_rules`, stop and report it, as the constraints say.
- If the step passes, it does not detect the bug. Stop and report that.

- [x] **Step 3: Test the real profile**

Replace the `writeContainerFile` call with:

```ts
    await writeContainerFile(container, PROFILE_FILE, JSON.stringify(OPENCODE_PLAYWRIGHT_PROFILE));
```

- [x] **Step 4: Run the complete gate**

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command exits 0 and the new step passes. If `format:check` fails on the two files of
this task, run `pnpm run format`, check that it changed only those files, and run the gate again. If
Docker or another prerequisite is unavailable, report the exact command and exit code; do not call
the gate passed.

- [x] **Step 5: Commit**

```bash
git diff --check
git add test/integration/scenarios/opencode-playwright-profile.ts test/integration/profile-application.test.ts
git commit -m "test: load the OpenCode Playwright profile with real nono (#48)"
```

Expected: only these two files are committed.
