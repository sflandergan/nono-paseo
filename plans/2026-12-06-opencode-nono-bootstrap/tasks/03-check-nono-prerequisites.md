# Task 03: Check nono prerequisites and build the launch prefix

**Objective:** Find nono on the daemon PATH, verify the installed official profile is usable, and construct the exact launch-wrap argument array without shell interpolation.

**Files:**
- Create: `src/runtime-security/profile-application/nono.ts`
- Test: `test/runtime-security/profile-application/nono.test.ts`

**Interfaces:**
- Consumes: `makeTempDir`, `removeTempDir` from `test/support/temp.ts` (Task 01).
- Produces: `OFFICIAL_PROFILE`, `TESTED_PACK_VERSION`, `TESTED_NONO_VERSION`, `PrerequisiteError`, `findNonoExecutable(pathEnv): Promise<string>`, `assertProfileUsable(nonoExecutable, signal?): Promise<void>`, `LaunchWrapTarget`, and `buildLaunchWrap(target): [string, ...string[]]`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/runtime-security/profile-application/nono.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  assertProfileUsable,
  buildLaunchWrap,
  findNonoExecutable,
  PrerequisiteError,
} from "../../../src/runtime-security/profile-application/nono.ts";
import { makeTempDir, removeTempDir } from "../../support/temp.ts";

test("resolves an executable found on PATH to its canonical absolute path", async () => {
  const base = await makeTempDir("nono-");
  try {
    const executable = join(base, "nono");
    await writeFile(executable, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    assert.equal(await findNonoExecutable(`/unrelated${":"}${base}`), executable);
  } finally {
    await removeTempDir(base);
  }
});

test("reports a missing nono executable with the install corrective action", async () => {
  await assert.rejects(
    findNonoExecutable("/no/such/bin"),
    (error: unknown) => {
      assert.ok(error instanceof PrerequisiteError);
      assert.match(error.message, /nono was not found on the daemon PATH/);
      return true;
    },
  );
});

test("skips a non-executable PATH candidate and finds the next one", async () => {
  const base = await makeTempDir("nono-");
  try {
    const decoy = join(base, "decoy");
    await mkdir(decoy, { recursive: true });
    await writeFile(join(decoy, "nono"), "#!/bin/sh\nexit 0\n", { mode: 0o644 });
    const goodDir = join(base, "good");
    await mkdir(goodDir, { recursive: true });
    const good = join(goodDir, "nono");
    await writeFile(good, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    assert.equal(await findNonoExecutable(`${decoy}:${goodDir}`), good);
  } finally {
    await removeTempDir(base);
  }
});

test("checks the installed official profile with a read-only profile-show command", async () => {
  const base = await makeTempDir("nono-");
  try {
    const script = join(base, "nono");
    const argsFile = join(base, "args.txt");
    await writeFile(
      script,
      `#!/bin/sh\nprintf '%s' "$*" > "${argsFile}"\nprintf '%s\\n' '{"name":"nolabs-ai/opencode"}'\n`,
      { mode: 0o755 },
    );
    await assertProfileUsable(script);
    assert.equal(await readFile(argsFile, "utf8"), "profile show nolabs-ai/opencode --json");
  } finally {
    await removeTempDir(base);
  }
});

test("reports an unusable official profile with the pack pull corrective action", async () => {
  const base = await makeTempDir("nono-");
  try {
    const script = join(base, "nono");
    await writeFile(script, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await assert.rejects(
      assertProfileUsable(script),
      (error: unknown) => {
        assert.ok(error instanceof PrerequisiteError);
        assert.match(error.message, /nono pull nolabs-ai\/opencode@0\.4\.2/);
        return true;
      },
    );
  } finally {
    await removeTempDir(base);
  }
});

test("reports a profile response that is not a JSON object", async () => {
  const base = await makeTempDir("nono-");
  try {
    const script = join(base, "nono");
    await writeFile(script, "#!/bin/sh\nprintf '%s\\n' 'not-json'\n", { mode: 0o755 });
    await assert.rejects(assertProfileUsable(script), PrerequisiteError);
  } finally {
    await removeTempDir(base);
  }
});

test("builds the exact nono prefix with separate arguments for a workspace path with metacharacters", () => {
  const root = "/work/my agent;$()";
  const wrap = buildLaunchWrap({ nonoExecutable: "/usr/bin/nono", workspaceDirectory: root });
  assert.deepEqual(wrap, [
    "/usr/bin/nono",
    "run",
    "--silent",
    "--profile",
    "nolabs-ai/opencode",
    "--workdir",
    root,
    "--allow",
    root,
    "--allow",
    "/tmp",
    "--",
  ]);
  assert.ok(!wrap.includes("--detached"));
  assert.ok(!wrap.includes("--allow-cwd"));
  assert.ok(!wrap.includes("--standalone"));
});
```

test("accepts an installed profile whose version differs from the documented baseline", async () => {
  const base = await makeTempDir("nono-");
  try {
    const script = join(base, "nono");
    await writeFile(
      script,
      "#!/bin/sh\nprintf '%s\\n' '{\"name\":\"nolabs-ai/opencode\",\"version\":\"9.9.9\"}'\n",
      { mode: 0o755 },
    );
    await assertProfileUsable(script);
  } finally {
    await removeTempDir(base);
  }
});

**Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/profile-application/nono.test.ts`
Expected: FAIL because `nono.ts` does not exist.

**Step 3: Write the minimal implementation**

```ts
// src/runtime-security/profile-application/nono.ts
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const OFFICIAL_PROFILE = "nolabs-ai/opencode";
export const TESTED_PACK_VERSION = "0.4.2";
export const TESTED_NONO_VERSION = "0.83.0";

export class PrerequisiteError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PrerequisiteError";
  }
}

export async function findNonoExecutable(pathEnv: string | undefined): Promise<string> {
  for (const entry of (pathEnv ?? "").split(delimiter)) {
    if (entry === "") continue;
    const directory = isAbsolute(entry) ? entry : resolve(entry);
    const candidate = join(directory, "nono");
    try {
      await access(candidate, constants.X_OK);
      if (!(await stat(candidate)).isFile()) continue;
      return await realpath(candidate);
    } catch {
      continue;
    }
  }
  throw new PrerequisiteError(
    "nono was not found on the daemon PATH. Install nono from https://nono.sh and make sure its executable is on the daemon PATH.",
  );
}

export async function assertProfileUsable(nonoExecutable: string, signal?: AbortSignal): Promise<void> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(nonoExecutable, ["profile", "show", OFFICIAL_PROFILE, "--json"], {
      encoding: "utf8",
      signal,
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
    }));
  } catch (error) {
    throw new PrerequisiteError(
      `The official nono profile ${OFFICIAL_PROFILE} is missing or unusable. Install it with: nono pull ${OFFICIAL_PROFILE}@${TESTED_PACK_VERSION}.`,
      { cause: error },
    );
  }

  let profile: unknown;
  try {
    profile = JSON.parse(stdout);
  } catch (error) {
    throw new PrerequisiteError(`nono could not describe the installed profile ${OFFICIAL_PROFILE}.`, { cause: error });
  }
  if (typeof profile !== "object" || profile === null || Array.isArray(profile)) {
    throw new PrerequisiteError(`nono returned an unexpected description of profile ${OFFICIAL_PROFILE}.`);
  }
}

export interface LaunchWrapTarget {
  readonly nonoExecutable: string;
  readonly workspaceDirectory: string;
}

export function buildLaunchWrap(target: LaunchWrapTarget): [string, ...string[]] {
  return [
    target.nonoExecutable,
    "run",
    "--silent",
    "--profile",
    OFFICIAL_PROFILE,
    "--workdir",
    target.workspaceDirectory,
    "--allow",
    target.workspaceDirectory,
    "--allow",
    "/tmp",
    "--",
  ];
}
```

`execFile` passes arguments without a shell; `profile show ... --json` is read-only and never installs or updates anything. No version comparison is performed, so a different installed version is not rejected.

**Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/profile-application/nono.test.ts && pnpm run typecheck && pnpm test`
Expected: all eight tests pass; typecheck and the unit gate pass.

**Step 5: Commit**

```bash
git add src/runtime-security/profile-application/nono.ts test/runtime-security/profile-application/nono.test.ts
git commit -m "feat: check nono prerequisites and construct the launch prefix"
```
