# Task 2: Determine Docker workspace mount availability from nono

**Objective:** Decide whether a launch may use Docker workspace mounts by asking nono about the workspace directory with the launch's own profile and grants.

**Dependencies:** Task 1.

**Consumes:**

```ts
// runtime-security/absolute-path.ts
type AbsolutePath
absolutePathFrom(path: string): AbsolutePath | null
isPathWithin(scope: AbsolutePath, candidate: AbsolutePath): boolean
// docker-access/docker-workspace-mounts/workspace-directory-identity.ts
readWorkspaceDirectoryIdentity(directory: DirectoryPath): Promise<WorkspaceDirectoryIdentity | null>
```

**Context:** Mounts are available when (1) `nono why --json` reports the workspace directory as allowed for `readwrite`, (2) no denied path of the resolved profile (`nono profile show --format manifest`, `filesystem.deny[].path`) lies inside it, and (3) both answers were obtained and understood. Each denied path is compared as written and with symlinks resolved. A launch vector (`PluginLaunchWrap`) is `[nono, "run", "--silent", ...grants, "--"]`, built by `profile-application/nono.ts`; `nono why` accepts the same grant arguments.

**Files:**
- Create: `src/runtime-security/profile-application/nono-command.ts`
- Create: `src/runtime-security/profile-application/nono-directory-access.ts`
- Create: `src/runtime-security/docker-access/resolved-path.ts`
- Create: `src/runtime-security/docker-access/symlink-resolution.ts`
- Create: `src/runtime-security/docker-access/docker-workspace-mounts/denied-paths-in-workspace.ts`
- Create: `src/runtime-security/docker-access/docker-workspace-mounts/launch-workspace-mount-availability.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Test: `test/runtime-security/docker-access/docker-workspace-mounts/launch-workspace-mount-availability.test.ts`

**Interfaces produced:**

```ts
// docker-access/resolved-path.ts
type ResolvedPath  // an AbsolutePath whose symlinks were followed when it was created
parseResolvedPath(value: unknown): ResolvedPath | null

// docker-access/symlink-resolution.ts
resolveSymlinks(path: string): Promise<{ path: ResolvedPath; exists: boolean }>

// docker-workspace-mounts/launch-workspace-mount-availability.ts
interface LaunchWorkspaceDirectory { workspaceDirectory: DirectoryPath; launch: PluginLaunchWrap }
interface LaunchWorkspaceMounts { identity: WorkspaceDirectoryIdentity | null; unavailableReason: string | null }
determineLaunchWorkspaceMounts(
  launchDirectory: LaunchWorkspaceDirectory,
  options: { signal?: AbortSignal; deadline: number },
): Promise<LaunchWorkspaceMounts>   // never rejects
```

- [ ] **Step 1: Write the failing tests**

`test/runtime-security/docker-access/docker-workspace-mounts/launch-workspace-mount-availability.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { determineLaunchWorkspaceMounts } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/launch-workspace-mount-availability.ts";
import { hookDeadlineFrom } from "../../../../src/runtime-security/hook-budget.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";

/** Availability of Docker workspace mounts, judged from a fake nono's answers. */

const FAKE_NONO = `#!/bin/sh
PATH=/usr/bin:/bin
directory=$(dirname "$0")
if [ "$1" = "why" ]; then
  printf '%s\\n' "$@" > "$directory/why-arguments"
  cat "$directory/why.json"
else
  pwd -P > "$directory/manifest-directory"
  cat "$directory/manifest.json"
fi
`;

async function createFixture(t: TestContext) {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "availability-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "workspace", "sub"), { recursive: true });
  const workspace = await resolveDirectoryPath(join(root, "workspace"), "workspace directory");
  const nono = join(root, "nono");
  await writeFile(nono, FAKE_NONO, { mode: 0o755 });
  const launch: PluginLaunchWrap = [
    nono,
    "run",
    "--silent",
    "--profile",
    "nolabs-ai/opencode",
    "--workdir",
    workspace,
    "--allow",
    workspace,
    "--",
  ];
  const answer = async (
    options: { why?: string; deny?: readonly string[]; manifest?: string } = {},
  ) => {
    await writeFile(join(root, "why.json"), options.why ?? '{"status":"allowed"}');
    const deny = (options.deny ?? []).map((path) => ({ path }));
    await writeFile(
      join(root, "manifest.json"),
      options.manifest ?? JSON.stringify({ filesystem: { deny } }),
    );
  };
  await answer();
  const determine = () =>
    determineLaunchWorkspaceMounts(
      { workspaceDirectory: workspace, launch },
      { deadline: hookDeadlineFrom() },
    );
  return { root, workspace, answer, determine };
}

test("a workspace directory nono grants read-write with no denied path inside makes Docker workspace mounts available", async (t) => {
  const { workspace, determine } = await createFixture(t);
  const result = await determine();
  assert.equal(result.unavailableReason, null);
  assert.equal(result.identity?.realPath, workspace);
});

test("nono is asked about the workspace directory with the launch's own profile and grants", async (t) => {
  const { root, workspace, determine } = await createFixture(t);
  await determine();
  const asked = (await readFile(join(root, "why-arguments"), "utf8")).trim().split("\n");
  assert.deepEqual(asked, [
    "why",
    "--json",
    "--profile",
    "nolabs-ai/opencode",
    "--workdir",
    workspace,
    "--allow",
    workspace,
    "--path",
    workspace,
    "--op",
    "readwrite",
  ]);
  assert.equal((await readFile(join(root, "manifest-directory"), "utf8")).trim(), workspace);
});

test("a workspace directory nono grants read-only leaves Docker workspace mounts unavailable", async (t) => {
  const { answer, determine } = await createFixture(t);
  await answer({ why: '{"status":"denied","reason":"insufficient_access"}' });
  assert.match((await determine()).unavailableReason ?? "", /does not grant .* read-write access/);
});

test("a denied path inside the workspace directory leaves Docker workspace mounts unavailable and names the path", async (t) => {
  const { workspace, answer, determine } = await createFixture(t);
  await answer({ deny: [`${workspace}/.env`] });
  assert.match((await determine()).unavailableReason ?? "", /denies ".*\.env"/);
});

test("a denied symlink that points into the workspace directory leaves Docker workspace mounts unavailable", async (t) => {
  const { root, workspace, answer, determine } = await createFixture(t);
  await symlink(join(workspace, "sub"), join(root, "link-into-workspace"));
  await answer({ deny: [join(root, "link-into-workspace")] });
  assert.match((await determine()).unavailableReason ?? "", /denies ".*link-into-workspace"/);
});

test("a denied path outside the workspace directory does not make Docker workspace mounts unavailable", async (t) => {
  const { root, answer, determine } = await createFixture(t);
  await answer({ deny: [join(root, "outside"), join(root, "workspace-secrets")] });
  assert.equal((await determine()).unavailableReason, null);
});

test("a denied pattern that starts inside or above the workspace directory leaves Docker workspace mounts unavailable", async (t) => {
  const { root, workspace, answer, determine } = await createFixture(t);
  for (const pattern of [`${workspace}/keys-*`, `${root}/**/*.pem`, `${root}/work*`]) {
    await answer({ deny: [pattern] });
    assert.notEqual((await determine()).unavailableReason, null, pattern);
  }
});

test("a denied pattern in a sibling directory does not make Docker workspace mounts unavailable", async (t) => {
  const { root, answer, determine } = await createFixture(t);
  await answer({ deny: [`${root}/workspace-secrets/*.pem`] });
  assert.equal((await determine()).unavailableReason, null);
});

test("nono output that cannot be understood leaves Docker workspace mounts unavailable", async (t) => {
  const { answer, determine } = await createFixture(t);
  for (const options of [
    { why: "not JSON" },
    { why: '{"status":"maybe"}' },
    { manifest: '{"filesystem":{}}' },
    { manifest: '{"filesystem":{"deny":[{}]}}' },
  ]) {
    await answer(options);
    assert.match(
      (await determine()).unavailableReason ?? "",
      /nono could not be asked/,
      JSON.stringify(options),
    );
  }
});

test("a failing nono command leaves Docker workspace mounts unavailable", async (t) => {
  const { root, determine } = await createFixture(t);
  await writeFile(join(root, "nono"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  assert.match((await determine()).unavailableReason ?? "", /nono could not be asked/);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-workspace-mounts/launch-workspace-mount-availability.test.ts`
Expected: FAIL, `Cannot find module .../launch-workspace-mount-availability.ts`

- [ ] **Step 3: Move the nono process runner into its own module**

`profile-application/nono-command.ts`:

```ts
import { execFile } from "node:child_process";
import { HOST_COMMAND_OUTPUT_LIMIT_BYTES } from "../host-command-limits.ts";

/** Runs one nono command on the host and captures its output. */

export interface NonoOutput {
  readonly stdout: string;
  readonly stderr: string;
}

export interface NonoCommandOptions {
  readonly signal?: AbortSignal;
  readonly timeout: number;
  readonly cwd?: string;
}

/** Rejects when the command fails; the error carries the command's `stderr`. */
export function runNono(
  executable: string,
  args: readonly string[],
  options: NonoCommandOptions,
): Promise<NonoOutput> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      [...args],
      {
        encoding: "utf8",
        timeout: options.timeout,
        maxBuffer: HOST_COMMAND_OUTPUT_LIMIT_BYTES,
        signal: options.signal,
        cwd: options.cwd,
      },
      (error, stdout, stderr) => {
        if (error) {
          if (typeof (error as Error & { stderr?: unknown }).stderr !== "string") {
            (error as Error & { stderr?: string }).stderr = stderr;
          }
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}
```

In `nono.ts`: delete `runNono`, the `NonoOutput` interface, and the `execFile` and `HOST_COMMAND_OUTPUT_LIMIT_BYTES` imports; add `import { runNono, type NonoOutput } from "./nono-command.ts";`; change `const OPENCODE_PACK` to `export const OPENCODE_PACK`; and change the two calls to:

```ts
    output = await runNono(executable, ["profile", "show", OPENCODE_PACK, "--json"], {
      signal,
      timeout,
    });
```

```ts
    await runNono(executable, ["pull", OPENCODE_PACK], { signal, timeout });
```

- [ ] **Step 4: Create the nono queries**

`profile-application/nono-directory-access.ts`:

```ts
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { hostCommandTimeoutMs } from "../host-command-limits.ts";
import type { DirectoryPath } from "./directory-path.ts";
import { runNono } from "./nono-command.ts";
import { OPENCODE_PACK } from "./nono.ts";

/** Asks nono what a launch may do in a directory and which paths its profile denies. */

export interface NonoDirectoryAccess {
  /** Whether nono grants the launch read and write access to the directory. */
  readonly readWriteGranted: boolean;
  /** The resolved profile's denied paths as nono writes them, patterns included. */
  readonly deniedPaths: readonly string[];
}

export interface NonoQueryOptions {
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

const NONO_QUERY_TIMEOUT_MS = 10_000;

/** Rejects when either answer cannot be obtained or understood. */
export async function readNonoDirectoryAccess(
  launch: PluginLaunchWrap,
  directory: DirectoryPath,
  options: NonoQueryOptions,
): Promise<NonoDirectoryAccess> {
  const grants = launchGrantArguments(launch);
  const run = (args: readonly string[]) =>
    runNono(launch[0], args, {
      signal: options.signal,
      cwd: directory,
      timeout: hostCommandTimeoutMs(NONO_QUERY_TIMEOUT_MS, options.deadline),
    });
  const [why, manifest] = await Promise.all([
    run(["why", "--json", ...grants, "--path", directory, "--op", "readwrite"]),
    run(["profile", "show", OPENCODE_PACK, "--format", "manifest"]),
  ]);
  return {
    readWriteGranted: parseReadWriteGranted(why.stdout),
    deniedPaths: parseDeniedPaths(manifest.stdout),
  };
}

/** The profile and grant arguments of a `nono run --silent ... --` launch. */
function launchGrantArguments(launch: PluginLaunchWrap): readonly string[] {
  if (launch[1] !== "run" || launch[2] !== "--silent" || launch.at(-1) !== "--") {
    throw new Error("the launch is not a nono run command");
  }
  return launch.slice(3, -1);
}

function parseReadWriteGranted(stdout: string): boolean {
  const answer: unknown = JSON.parse(stdout);
  const status = isRecord(answer) ? answer["status"] : undefined;
  if (status !== "allowed" && status !== "denied") {
    throw new Error("nono why reported no allowed or denied status");
  }
  return status === "allowed";
}

/** A manifest without a `deny` list is not understood, so a renamed field cannot pass as empty. */
function parseDeniedPaths(stdout: string): readonly string[] {
  const manifest: unknown = JSON.parse(stdout);
  const filesystem = isRecord(manifest) ? manifest["filesystem"] : undefined;
  const deny = isRecord(filesystem) ? filesystem["deny"] : undefined;
  if (!Array.isArray(deny)) throw new Error("the nono manifest has no filesystem.deny list");
  return deny.map((entry) => {
    const path = isRecord(entry) ? entry["path"] : undefined;
    if (typeof path !== "string" || path === "") {
      throw new Error("a denied path in the nono manifest has no path");
    }
    return path;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
```

- [ ] **Step 5: Create the path resolution modules**

`docker-access/resolved-path.ts`:

```ts
import { absolutePathFrom, type AbsolutePath } from "../absolute-path.ts";

/** An absolute, normalised host path with its symlinks followed; it may not exist. */

declare const resolvedPathBrand: unique symbol;

export type ResolvedPath = AbsolutePath & { readonly [resolvedPathBrand]: "ResolvedPath" };

/** A normalised absolute path, or `null`; the caller vouches that symlinks were followed. */
export function parseResolvedPath(value: unknown): ResolvedPath | null {
  return typeof value === "string" && absolutePathFrom(value) === value
    ? (value as ResolvedPath)
    : null;
}
```

`docker-access/symlink-resolution.ts`:

```ts
import { readlink, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseResolvedPath, type ResolvedPath } from "./resolved-path.ts";

/** Resolves a host path with every symlink followed, also when the path does not exist. */

export interface SymlinkResolution {
  readonly path: ResolvedPath;
  readonly exists: boolean;
}

const MAXIMUM_FOLLOWED_LINKS = 40;

/**
 * Normalises `.` and `..`, then follows symlinks, including ones whose target is missing. For a
 * missing path the nearest existing parent is resolved. Rejects for loops, a file used as a
 * directory, and unreadable parents.
 */
export function resolveSymlinks(path: string): Promise<SymlinkResolution> {
  return resolveFrom(resolve(path), 0);
}

async function resolveFrom(path: string, followed: number): Promise<SymlinkResolution> {
  try {
    return { path: resolved(await realpath(path)), exists: true };
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
  }
  const parent = dirname(path);
  if (parent === path) return { path: resolved(path), exists: false };
  const holder = await resolveFrom(parent, followed);
  const candidate = join(holder.path, basename(path));
  const target = await linkTargetOf(candidate);
  if (target === null) return { path: resolved(candidate), exists: false };
  if (followed >= MAXIMUM_FOLLOWED_LINKS) {
    throw new Error(`too many symbolic links at ${candidate}`);
  }
  return resolveFrom(resolve(holder.path, target), followed + 1);
}

/** The target of the symlink at `path`, or `null` when there is no symlink there. */
async function linkTargetOf(path: string): Promise<string | null> {
  try {
    return await readlink(path);
  } catch (error) {
    if (hasCode(error, "ENOENT") || hasCode(error, "EINVAL")) return null;
    throw error;
  }
}

function resolved(path: string): ResolvedPath {
  const parsed = parseResolvedPath(path);
  if (parsed === null) throw new Error(`"${path}" is not a normalised absolute path`);
  return parsed;
}

function hasCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}
```

- [ ] **Step 6: Create the judgement modules**

`docker-workspace-mounts/denied-paths-in-workspace.ts`:

```ts
import { absolutePathFrom, isPathWithin, type AbsolutePath } from "../../absolute-path.ts";
import type { DirectoryPath } from "../../profile-application/directory-path.ts";
import { resolveSymlinks } from "../symlink-resolution.ts";

/** Finds a path nono denies that would be exposed by mounting the workspace directory. */

const FIRST_WILDCARD = /[*?[{]/;

/** The first denied path or pattern that reaches into the workspace directory, or `null`. */
export async function findDeniedPathInWorkspace(
  deniedPaths: readonly string[],
  workspaceDirectory: DirectoryPath,
): Promise<string | null> {
  for (const denied of deniedPaths) {
    if (await reachesInto(denied, workspaceDirectory)) return denied;
  }
  return null;
}

/**
 * A path reaches in when it lies inside the workspace directory, as written or with symlinks
 * resolved. A pattern is judged by the directory holding its first wildcard, which reaches in
 * when it lies inside the workspace directory or is one of its parents. A relative entry cannot be
 * judged and counts as reaching in.
 */
async function reachesInto(denied: string, workspaceDirectory: DirectoryPath): Promise<boolean> {
  const wildcard = denied.search(FIRST_WILDCARD);
  const judged = absolutePathFrom(
    wildcard === -1 ? denied : denied.slice(0, denied.lastIndexOf("/", wildcard) + 1),
  );
  if (judged === null) return true;
  const forms = await writtenAndResolved(judged);
  return forms.some(
    (path) =>
      isPathWithin(workspaceDirectory, path) ||
      (wildcard !== -1 && isPathWithin(path, workspaceDirectory)),
  );
}

async function writtenAndResolved(written: AbsolutePath): Promise<readonly AbsolutePath[]> {
  try {
    return [written, (await resolveSymlinks(written)).path];
  } catch {
    return [written];
  }
}
```

`docker-workspace-mounts/launch-workspace-mount-availability.ts`:

```ts
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { describeError } from "../../error-description.ts";
import type { DirectoryPath } from "../../profile-application/directory-path.ts";
import {
  readNonoDirectoryAccess,
  type NonoQueryOptions,
} from "../../profile-application/nono-directory-access.ts";
import { findDeniedPathInWorkspace } from "./denied-paths-in-workspace.ts";
import {
  readWorkspaceDirectoryIdentity,
  type WorkspaceDirectoryIdentity,
} from "./workspace-directory-identity.ts";

/** Determines at a launch whether its agent may use Docker workspace mounts. */

/** The workspace directory of one launch and the launch command that grants it. */
export interface LaunchWorkspaceDirectory {
  readonly workspaceDirectory: DirectoryPath;
  readonly launch: PluginLaunchWrap;
}

export interface LaunchWorkspaceMounts {
  readonly identity: WorkspaceDirectoryIdentity | null;
  /** `null` when Docker workspace mounts are available. */
  readonly unavailableReason: string | null;
}

/** Never rejects: whatever cannot be determined becomes the reason mounts are unavailable. */
export async function determineLaunchWorkspaceMounts(
  { workspaceDirectory, launch }: LaunchWorkspaceDirectory,
  options: NonoQueryOptions,
): Promise<LaunchWorkspaceMounts> {
  const identity = await readWorkspaceDirectoryIdentity(workspaceDirectory);
  if (identity === null) {
    const reason = `the workspace directory "${workspaceDirectory}" could not be identified`;
    return { identity, unavailableReason: reason };
  }
  return {
    identity,
    unavailableReason: await unavailableReason(workspaceDirectory, launch, options),
  };
}

async function unavailableReason(
  workspaceDirectory: DirectoryPath,
  launch: PluginLaunchWrap,
  options: NonoQueryOptions,
): Promise<string | null> {
  try {
    const access = await readNonoDirectoryAccess(launch, workspaceDirectory, options);
    if (!access.readWriteGranted) {
      return `nono does not grant the workspace directory "${workspaceDirectory}" read-write access`;
    }
    const denied = await findDeniedPathInWorkspace(access.deniedPaths, workspaceDirectory);
    return denied === null
      ? null
      : `the nono profile denies "${denied}", which reaches into the workspace directory "${workspaceDirectory}"`;
  } catch (error) {
    return `nono could not be asked about the workspace directory: ${describeError(error)}`;
  }
}
```

- [ ] **Step 7: Run the tests**

Run: `node --test test/runtime-security/docker-access/docker-workspace-mounts/launch-workspace-mount-availability.test.ts`
Expected: PASS, 10 tests

- [ ] **Step 8: Check against the real nono**

Run from the repository root:

```bash
nono why --json --profile nolabs-ai/opencode --workdir "$PWD" --allow "$PWD" --path "$PWD" --op readwrite
nono profile show nolabs-ai/opencode --format manifest | head -20
```

Expected: `"status": "allowed"`, and a JSON manifest. If `nono` is not installed, report this step as not run.

- [ ] **Step 9: Verify and commit**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass

```bash
git add src/runtime-security test/runtime-security
git commit -m "Determine Docker workspace mount availability from nono (#24)"
```
