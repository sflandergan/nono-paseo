# Task 01: Prepare the official pack with the profile

**Objective:** Move the official pack check and `nono pull` from launch construction into
`prepareOpenCodeProfile`, without changing when a launch is refused.

**Finding:** D1, PR #49 thread `5046070948`: "Wouldn't this be the perfect place do run the nono
pull?"

**Files** (source below `src/runtime-security/profile-application/`, tests below
`test/runtime-security/profile-application/`):
- Create: `opencode-pack.ts`, `nono-executable.ts`
- Modify: `prepare-opencode-profile.ts`, `nono.ts`, `apply-profile.ts`
- Create: `opencode-pack.test.ts`, `nono-executable.test.ts`
- Modify: `prepare-opencode-profile.test.ts`, `nono.test.ts`
- Modify: `plans/2026-12-23-opencode-playwright-profile/spec.md`,
  `docs/features/profile-application.md`

**Dependencies:** None.

**Interfaces produced:**

```ts
// nono-executable.ts
export async function findNonoExecutable(): Promise<FilePath>;

// opencode-pack.ts
export interface EnsureOpenCodePackOptions {
  /** Aborts the check or pull when Paseo cancels the opening. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}
export async function ensureOpenCodePack(
  nonoExecutable: FilePath,
  options: EnsureOpenCodePackOptions,
): Promise<void>;

// prepare-opencode-profile.ts
export interface PrepareOpenCodeProfileOptions extends EnsureOpenCodePackOptions {
  readonly nonoExecutable: FilePath;
  readonly paseoHome: DirectoryPath;
  readonly logger: PluginLogger;
  /** Overrides the host platform in tests. */
  readonly platform?: NodeJS.Platform;
}
export async function prepareOpenCodeProfile(
  options: PrepareOpenCodeProfileOptions,
): Promise<OpenCodeProfile>;

// nono.ts: synchronous, and `BuildNonoLaunchCommandInput` gains `nonoExecutable`
export function buildNonoLaunchCommand(input: BuildNonoLaunchCommandInput): PluginLaunchWrap;
```

## Constraints

- A missing nono, a failed pack check, a failed pull, an unusable pack, an abort, or an exceeded
  deadline refuses the launch on every platform. None of these may reach the fallback to the
  official profile, so the pack step stays outside the `try` block.
- Only a failure to write or resolve the macOS profile file warns once and falls back.
- Do not change error messages, timeouts, the shared concurrent pull, the launch arguments, or the
  profile content.
- `OPENCODE_PACK` stays in `opencode-profile.ts`.
- Delete moved code from its old place. Leave no re-export.

- [x] **Step 1: Write the failing preparation tests**

In `prepare-opencode-profile.test.ts`, extend the fixture with a fake nono. Add these imports:

```ts
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";
import {
  resolveFilePath,
  type FilePath,
} from "../../../src/runtime-security/profile-application/file-path.ts";
```

Replace `ProfileFixture`, `createFixture`, and `loggerFor` with:

```ts
const USABLE_PACK = JSON.stringify({ name: "opencode", filesystem: {}, network: {}, workdir: {} });

/** Reports the official pack as installed while `pack-installed` exists; every pull fails. */
const FAKE_NONO = `#!/bin/sh
PATH=/usr/bin:/bin
directory=$(dirname "$0")
printf '%s\\n' "$*" >> "$directory/commands"
if [ "$1" = "pull" ]; then echo 'registry unreachable' >&2; exit 1; fi
if [ -f "$directory/pack-installed" ]; then printf '%s' '${USABLE_PACK}'; exit 0; fi
echo 'nono: Profile not found: nolabs-ai/opencode' >&2
exit 1
`;

interface ProfileFixture {
  readonly paseoHome: DirectoryPath;
  readonly nonoExecutable: FilePath;
  readonly warnings: string[];
}

async function createFixture(
  t: TestContext,
  { packInstalled = true }: { readonly packInstalled?: boolean } = {},
): Promise<ProfileFixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "opencode-profile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const nono = join(root, "nono");
  await writeFile(nono, FAKE_NONO, { mode: 0o755 });
  if (packInstalled) await writeFile(join(root, "pack-installed"), "");
  return {
    paseoHome: await resolveDirectoryPath(root, "Paseo home directory"),
    nonoExecutable: await resolveFilePath(nono, "nono executable"),
    warnings: [],
  };
}

function prepareOn(platform: NodeJS.Platform, fixture: ProfileFixture) {
  return prepareOpenCodeProfile({
    nonoExecutable: fixture.nonoExecutable,
    paseoHome: fixture.paseoHome,
    logger: { warn: (message) => fixture.warnings.push(message) },
    deadline: hookDeadlineFrom(),
    platform,
  });
}
```

In the existing tests, replace each
`prepareOpenCodeProfile(fixture.paseoHome, loggerFor(fixture), "<platform>")` with
`prepareOn("<platform>", fixture)`. Then add:

```ts
test("an opening on macOS checks that the official OpenCode pack is installed", async (t) => {
  const fixture = await createFixture(t);

  await prepareOn("darwin", fixture);

  assert.equal(
    await readFile(join(fixture.paseoHome, "commands"), "utf8"),
    "profile show nolabs-ai/opencode --json\n",
  );
});

test("an opening on macOS that cannot pull the missing official OpenCode pack is refused", async (t) => {
  const fixture = await createFixture(t, { packInstalled: false });

  await assert.rejects(prepareOn("darwin", fixture), /automatic pull.*registry unreachable/s);

  assert.deepEqual(fixture.warnings, []);
  await assert.rejects(stat(openCodePlaywrightProfilePath(fixture.paseoHome)), { code: "ENOENT" });
});
```

- [x] **Step 2: See them fail**

```bash
node --test test/runtime-security/profile-application/prepare-opencode-profile.test.ts
```

Expected: the file fails, because `prepareOpenCodeProfile` does not accept an options object yet.

- [x] **Step 3: Extract the executable lookup**

Create `nono-executable.ts`. Move `NONO_EXECUTABLE` and `findNonoExecutable` from `nono.ts`
unchanged, and export the function:

```ts
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { type FilePath, resolveFilePath } from "./file-path.ts";

/** Finds the nono executable that the Paseo daemon uses. */

const NONO_EXECUTABLE = "nono";

/** Searches the daemon `PATH` and returns the canonical path; rejects when nono is not on it. */
export async function findNonoExecutable(): Promise<FilePath> {
  // The body moved from nono.ts, unchanged.
}
```

- [x] **Step 4: Extract the pack check and pull**

Create `opencode-pack.ts` with this header and entry point:

```ts
import type { FilePath } from "./file-path.ts";
import { runNono, type NonoOutput } from "./nono-command.ts";
import { OPENCODE_PACK } from "./opencode-profile.ts";

/** Makes nono's official OpenCode pack available: checks it, and pulls it once when missing. */
```

Follow it with `EnsureOpenCodePackOptions` from **Interfaces produced**, the constants
`PROFILE_CHECK_TIMEOUT_MS` and `PACK_PULL_TIMEOUT_MS`, and the exported `ensureOpenCodePack`:

```ts
/**
 * Inspects the installed pack with `nono profile show`. A missing pack is pulled once, shared by
 * concurrent openings, and inspected again; an installed pack is never updated. Rejects with a
 * corrective action when the pack is not usable afterwards, and stops at the deadline or abort.
 */
export async function ensureOpenCodePack(
  nonoExecutable: FilePath,
  { signal, deadline }: EnsureOpenCodePackOptions,
): Promise<void> {
  // The body moved from nono.ts, with `executable` renamed to `nonoExecutable`.
}
```

Below it, move these from `nono.ts` unchanged: `ProfileInspection`, `packPull` with its comment,
`inspectOpenCodeProfile`, `profileUnavailableError`, `profileDescriptionError`,
`isMissingPackMessage`, `pullOpenCodePackOnce`, `runPackPull`, `awaitPull`, `createAbortError`,
`remainingTimeout`, `describeProfileProblem`, `isAbortError`, `describeCommandFailure`, and
`truncate`.

- [x] **Step 5: Prepare the pack before the profile file**

In `prepare-opencode-profile.ts`, import `ensureOpenCodePack`, `type EnsureOpenCodePackOptions`, and
`type FilePath`, add `PrepareOpenCodeProfileOptions` from **Interfaces produced** after the header
comment, and replace the function:

```ts
/**
 * Ensures the official pack on every platform, because the OpenCode Playwright profile extends it;
 * a pack that cannot be made usable refuses the opening. On macOS, then rewrites the OpenCode
 * Playwright profile's file, because nono reads the profile from disk, and returns its path. If
 * only that write fails, warns once with the path and cause and returns the official pack, so the
 * launch stays sandboxed. Other platforms use the official pack and write nothing.
 */
export async function prepareOpenCodeProfile(
  options: PrepareOpenCodeProfileOptions,
): Promise<OpenCodeProfile> {
  const { nonoExecutable, paseoHome, logger, signal, deadline } = options;
  await ensureOpenCodePack(nonoExecutable, { signal, deadline });
  if ((options.platform ?? process.platform) !== "darwin") return OPENCODE_PACK;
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

- [x] **Step 6: Reduce launch construction to arguments**

In `nono.ts`:

1. Delete the moved code, `BuildNonoLaunchCommandOptions`, and the imports that are now unused.
   `OPENCODE_PACK` is no longer imported here; `type OpenCodeProfile` still is.
2. Add this as the first field of `BuildNonoLaunchCommandInput`:

   ```ts
     /** The canonical nono executable that starts the sandbox. */
     readonly nonoExecutable: FilePath;
   ```

3. Change the header comment to
   `/** Assembles the nono launch command that runs an OpenCode agent in its sandbox. */`.
4. Merge `buildNonoArguments` into the exported function: keep its returned array, and use
   `input.nonoExecutable` as the first element. Give the function this comment:

   ```ts
   /**
    * Builds the executable and launch arguments that run an OpenCode harness under nono. Performs no
    * I/O: the caller has found nono and prepared `input.profile`. Each path is one literal argument.
    * Directories already covered by the scope's read-write grant get no grant of their own; the
    * fields of the input describe the other grants.
    */
   export function buildNonoLaunchCommand(input: BuildNonoLaunchCommandInput): PluginLaunchWrap {
   ```

In `apply-profile.ts`, import `findNonoExecutable` and replace the two lines that resolve
`paseoHome` and `profile` with:

```ts
  const paseoHome = await resolvePaseoHomeDirectory();
  const nonoExecutable = await findNonoExecutable();
  const profile = await prepareOpenCodeProfile({
    nonoExecutable,
    paseoHome,
    logger: options.logger,
    signal: context.signal,
    deadline: options.deadline,
    platform: options.platform,
  });
```

Pass `nonoExecutable` as the first field of the `buildNonoLaunchCommand` input, and drop that call's
`await` and its second argument. `applyProfile` was already over 40 lines; keep it as one sequential
composition and say so in the audit of Step 10.

- [x] **Step 7: Move the tests to the modules they cover**

Create `nono-executable.test.ts` from these two tests of `nono.test.ts`, calling
`findNonoExecutable()` inside `withPluginEnvironment`:

- "discovering nono on the daemon PATH yields its canonical absolute path": compare the returned
  path with `realpath(fixture.executable)` and with the symlink below `bin`.
- "a missing nono installation prevents an OpenCode launch": rename it to "nono missing from the
  daemon PATH is reported with the action to install it". Keep both message assertions.

Create `opencode-pack.test.ts` from these tests of `nono.test.ts`, with the fixtures they use:

- "checking the official OpenCode profile runs nono profile show"
- "a failing nono profile check prevents an OpenCode launch"
- "an unparsable profile description prevents an OpenCode launch"
- "an unresolved profile description prevents an OpenCode launch"
- "cancelling an OpenCode launch stops the prerequisite check"
- "a missing official pack is pulled and rechecked before the launch of a supported provider"
- "an installed official pack is not pulled"
- "a failed automatic pull refuses the launch with a manual repair action"
- "concurrent openings of a supported provider share one automatic pack pull"
- "cancelling during the automatic pack pull stops the prerequisite check"
- "an installed but unusable profile is not pulled"

In each, replace the `buildNonoLaunchCommand` call with the following, adding
`signal: controller.signal` in the two cancellation tests:

```ts
ensureOpenCodePack(await resolveFilePath(fixture.executable, "nono executable"), {
  deadline: hookDeadlineFrom(),
});
```

Keep their names and every assertion about messages and nono invocations. Drop the launch-vector
assertion from the "pulled and rechecked" test and the `launches.length` assertion from the
concurrency test: `ensureOpenCodePack` returns nothing. Remove the fixtures' `PATH` symlink and
OpenCode runtime directory where no moved test uses them.

In `nono.test.ts`:

- Keep the launch-argument tests and the compile-time contract functions. Pass `nonoExecutable` in
  each input, using `fixture.executable as FilePath` in helpers and `directory as FilePath` in the
  contract functions, and drop the `withPluginEnvironment` wrappers.
- Replace "a launch with the OpenCode Playwright profile still checks that the official pack is
  installed" with "a launch names the OpenCode Playwright profile file prepared for it". Keep only
  its `--profile` assertion; Step 1 covers the pack check.
- Reduce the fixture to what the remaining tests use: a canonical path for nono and the OpenCode
  runtime directory. Remove the unused fake script, options, and imports.
- Change the header comment to `/** The nono launch arguments for an OpenCode agent. */`.

- [x] **Step 8: Run the profile application tests**

```bash
node --test test/runtime-security/profile-application/*.test.ts test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
```

Expected: both commands exit 0. Check that every test title listed in Step 7 still exists once,
under its old or its new name.

- [x] **Step 9: Update the spec and the feature map**

In `spec.md`:

1. Replace the paragraph below the platform list in **Selection** with:

   ```markdown
   `prepareOpenCodeProfile` is the only place that makes this choice. On every platform it first checks
   the official pack and pulls it when missing, because both profiles need it. On macOS it then writes
   the profile file, because nono reads the profile from disk.
   ```

2. In **Errors**, replace the row for the missing official pack with:

   ```markdown
   | The official pack is missing | Pulled once, as today |
   | nono is missing, or the pack check or pull fails | The opening is refused on every platform; this never falls back |
   ```

3. In **New modules**, replace the `prepare-opencode-profile.ts` row and add two rows after it:

   ```markdown
   | `profile-application/prepare-opencode-profile.ts` | `prepareOpenCodeProfile(...): Promise<OpenCodeProfile>` | Ensures the official pack and makes the platform choice; on macOS, writes the profile file or falls back with a warning |
   | `profile-application/opencode-pack.ts` | `ensureOpenCodePack(...)` | Checks the official pack and pulls it once when missing; moved from `nono.ts` |
   | `profile-application/nono-executable.ts` | `findNonoExecutable()` | Finds nono on the daemon `PATH`; moved from `nono.ts` |
   ```

4. In **Changed modules**, replace the `apply-profile.ts` and `nono.ts` rows with:

   ```markdown
   | `profile-application/apply-profile.ts` | Finds nono once, calls `prepareOpenCodeProfile`, and passes both results on; `ApplyProfileOptions` gains `logger`, and `platform` for tests |
   | `profile-application/nono.ts` | Only assembles launch arguments; `BuildNonoLaunchCommandInput` gains `nonoExecutable` and `profile` |
   ```

5. In **Data flow**, replace the `applyProfile` branch with:

   ```text
   ├─ applyProfile
   │  ├─ findNonoExecutable
   │  ├─ prepareOpenCodeProfile
   │  │  ├─ ensureOpenCodePack               (check, or pull when missing)
   │  │  └─ writeOpenCodePlaywrightProfile   (macOS only)
   │  │     └─ writeFileAtomically
   │  └─ buildNonoLaunchCommand({ nonoExecutable, profile, ... })
   │     └─ nono run --silent --profile <profile> ...
   ```

6. In **Testing**, add after the bullet about a failed write:

   ```markdown
   - a failed pull of the official pack refuses a macOS opening instead of falling back;
   ```

In `docs/features/profile-application.md`:

1. In **Failures**, add after the Paseo home bullet:

   ```markdown
   - **nono is missing, or the official pack cannot be checked or pulled:** the opening is refused.
   ```

2. In **Main Packages and Entry Points**, replace the `prepare-opencode-profile.ts` bullet with:

   ```markdown
   - `src/runtime-security/profile-application/prepare-opencode-profile.ts` — ensures the official
     pack, chooses the profile for the platform, writes it on macOS, and falls back to the official
     profile when that write fails.
   - `src/runtime-security/profile-application/opencode-pack.ts` — checks the official pack and pulls
     it when missing.
   ```

- [x] **Step 10: Check the whole change and commit**

```bash
pnpm run format
pnpm run typecheck
pnpm test
pnpm run format:check
git diff --check
```

Expected: every command exits 0, and formatting changed only this task's files. Complete the
changed-code audit in `docs/CODING_GUIDELINES.md`.

```bash
git add src/runtime-security/profile-application/{opencode-pack,nono-executable,prepare-opencode-profile,nono,apply-profile}.ts test/runtime-security/profile-application/{opencode-pack,nono-executable,prepare-opencode-profile,nono}.test.ts plans/2026-12-23-opencode-playwright-profile/spec.md docs/features/profile-application.md
git commit -m "refactor: prepare the official OpenCode pack together with the profile (#48)"
```

Expected: only these eleven files are committed.
