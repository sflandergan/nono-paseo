# Task 2: Docker workspace mount permission

**Objective:** Decide whether an agent may use Docker workspace mounts by asking nono about the workspace directory with the profile and grants the agent runs with.

**Dependencies:** Task 1.

**Consumes:**

```ts
// runtime-security/absolute-path.ts
type AbsolutePath
parseAbsolutePath(value: unknown): AbsolutePath | null
isPathWithin(scope: AbsolutePath, candidate: AbsolutePath): boolean
// docker-access/docker-workspace-mounts/workspace-directory-identity.ts
readWorkspaceDirectoryIdentity(directory: AbsolutePath): Promise<WorkspaceDirectoryIdentity | null>
// docker-access/docker-workspace-mounts/mount-permission.ts
type MountPermission =
  | { allowed: true; workspaceDirectory: AbsolutePath }
  | { allowed: false; reason: string }
```

**Context:** Mounts are allowed when (1) `nono why --json --op readwrite` reports `read+write` access to the workspace directory, (2) no denied path of the resolved profile (`nono profile show --format manifest`, `filesystem.deny[].path`) lies inside it, and (3) both answers were obtained and understood. Each denied path is compared as written and with symlinks resolved; one that cannot be resolved makes mounts refused, except when a file is used as a directory (`ENOTDIR`), because nothing can exist there. nono 0.84.0 answers `{"status":"allowed","access":"read+write",...}`, or `{"status":"denied","reason":"insufficient_access","matching_capability":{"access":"read",...}}`. The nono command (the SDK type `PluginLaunchWrap`) is `[nono, "run", "--silent", ...grants, "--"]`, built by `profile-application/nono.ts`; `nono why` accepts the same grant arguments.

**Files:**
- Create: `src/runtime-security/error-code.ts`
- Create: `src/runtime-security/profile-application/nono-command.ts`
- Create: `src/runtime-security/profile-application/nono-directory-access.ts`
- Create: `src/runtime-security/docker-access/resolved-path.ts`
- Create: `src/runtime-security/docker-access/symlink-resolution.ts`
- Create: `src/runtime-security/docker-access/docker-workspace-mounts/denied-paths-in-workspace.ts`
- Create: `src/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Test: `test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`

**Interfaces produced:**

```ts
// docker-access/resolved-path.ts
type ResolvedPath  // an AbsolutePath whose symlinks were followed when it was created
parseResolvedPath(value: unknown): ResolvedPath | null

// docker-access/symlink-resolution.ts
resolveSymlinks(path: AbsolutePath): Promise<{ path: ResolvedPath; exists: boolean }>

// runtime-security/error-code.ts
hasErrorCode(error: unknown, code: string): boolean

// profile-application/nono-directory-access.ts
type NonoAccessLevel = "none" | "read" | "write" | "read+write"
interface NonoQueryOptions { signal?: AbortSignal; deadline: number }

// docker-workspace-mounts/mount-permission-check.ts
checkMountPermission(
  workspaceDirectory: DirectoryPath,
  nonoCommand: PluginLaunchWrap,
  options: NonoQueryOptions,
): Promise<{ identity: WorkspaceDirectoryIdentity | null; permission: MountPermission }>   // never rejects
```

- [ ] **Step 1: Write the failing tests**

`test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { checkMountPermission } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.ts";
import type { MountPermission } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/mount-permission.ts";
import { hookDeadlineFrom } from "../../../../src/runtime-security/hook-budget.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";

/** Permission to use Docker workspace mounts, judged from a fake nono's answers. */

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
  const root = await mkdtemp(join(parent, "mount-permission-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "workspace", "sub"), { recursive: true });
  const workspace = await resolveDirectoryPath(join(root, "workspace"), "workspace directory");
  const nono = join(root, "nono");
  await writeFile(nono, FAKE_NONO, { mode: 0o755 });
  const nonoCommand: PluginLaunchWrap = [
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
    await writeFile(join(root, "why.json"), options.why ?? '{"status":"allowed","access":"read+write"}');
    const deny = (options.deny ?? []).map((path) => ({ path }));
    await writeFile(
      join(root, "manifest.json"),
      options.manifest ?? JSON.stringify({ filesystem: { deny } }),
    );
  };
  await answer();
  const check = () =>
    checkMountPermission(workspace, nonoCommand, { deadline: hookDeadlineFrom() });
  return { root, workspace, answer, check };
}

function refusalReason({ permission }: { readonly permission: MountPermission }): string {
  assert.equal(permission.allowed, false);
  return permission.allowed ? "" : permission.reason;
}

test("an agent with read-write access to its workspace directory and no denied path inside may use Docker workspace mounts", async (t) => {
  const { workspace, check } = await createFixture(t);
  const result = await check();
  assert.deepEqual(result.permission, { allowed: true, workspaceDirectory: workspace });
  assert.equal(result.identity?.realPath, workspace);
});

test("nono is asked about the workspace directory with the profile and grants the agent runs with", async (t) => {
  const { root, workspace, check } = await createFixture(t);
  await check();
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

test("an agent with read-only access to its workspace directory may not use Docker workspace mounts", async (t) => {
  const { answer, check } = await createFixture(t);
  await answer({
    why: '{"status":"denied","reason":"insufficient_access","matching_capability":{"access":"read"}}',
  });
  assert.match(refusalReason(await check()), /grants read access .* read\+write is needed/);
});

test("a denied path inside the workspace directory refuses Docker workspace mounts and names the path", async (t) => {
  const { workspace, answer, check } = await createFixture(t);
  await answer({ deny: [`${workspace}/.env`] });
  assert.match(refusalReason(await check()), /denies ".*\.env"/);
});

test("a denied symlink that points into the workspace directory refuses Docker workspace mounts", async (t) => {
  const { root, workspace, answer, check } = await createFixture(t);
  await symlink(join(workspace, "sub"), join(root, "link-into-workspace"));
  await answer({ deny: [join(root, "link-into-workspace")] });
  assert.match(refusalReason(await check()), /denies ".*link-into-workspace"/);
});

test("a denied path outside the workspace directory still allows Docker workspace mounts", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await answer({ deny: [join(root, "outside"), join(root, "workspace-secrets")] });
  assert.equal((await check()).permission.allowed, true);
});

test("a denied pattern that starts inside or above the workspace directory refuses Docker workspace mounts", async (t) => {
  const { root, workspace, answer, check } = await createFixture(t);
  for (const pattern of [`${workspace}/keys-*`, `${root}/**/*.pem`, `${root}/work*`]) {
    await answer({ deny: [pattern] });
    assert.equal((await check()).permission.allowed, false, pattern);
  }
});

test("a denied pattern in a sibling directory still allows Docker workspace mounts", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await answer({ deny: [`${root}/workspace-secrets/*.pem`] });
  assert.equal((await check()).permission.allowed, true);
});

test("a denied path whose symlinks cannot be followed refuses Docker workspace mounts and names the path", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await symlink(join(root, "loop"), join(root, "loop"));
  await answer({ deny: [join(root, "loop")] });
  assert.match(refusalReason(await check()), /denied path ".*loop" cannot be resolved/);
});

test("a denied path below a file, where nothing can exist, still allows Docker workspace mounts", async (t) => {
  const { root, answer, check } = await createFixture(t);
  await answer({ deny: [join(root, "nono", "below-a-file")] });
  assert.equal((await check()).permission.allowed, true);
});

test("nono output that cannot be understood refuses Docker workspace mounts", async (t) => {
  const { answer, check } = await createFixture(t);
  for (const options of [
    { why: "not JSON" },
    { why: '{"status":"maybe"}' },
    { why: '{"status":"allowed"}' },
    { why: '{"status":"allowed","access":"everything"}' },
    { manifest: '{"filesystem":{}}' },
    { manifest: '{"filesystem":{"deny":[{}]}}' },
  ]) {
    await answer(options);
    assert.match(
      refusalReason(await check()),
      /could not be determined/,
      JSON.stringify(options),
    );
  }
});

test("a failing nono command refuses Docker workspace mounts", async (t) => {
  const { root, check } = await createFixture(t);
  await writeFile(join(root, "nono"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  assert.match(refusalReason(await check()), /could not be determined/);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`
Expected: FAIL, `Cannot find module .../mount-permission-check.ts`

- [ ] **Step 3: Move the nono process runner into its own module**

`profile-application/nono-command.ts`:

```ts
import { execFile } from "node:child_process";
import { HOST_COMMAND_OUTPUT_LIMIT_BYTES } from "../host-command-limits.ts";
import type { DirectoryPath } from "./directory-path.ts";

/** Runs one nono command on the host and captures its output. */

export interface NonoOutput {
  readonly stdout: string;
  readonly stderr: string;
}

export interface NonoCommandOptions {
  readonly signal?: AbortSignal;
  readonly timeout: number;
  /** nono's working directory, which it expands `$WORKDIR` from; the plugin's own by default. */
  readonly cwd?: DirectoryPath;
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

/** Asks nono what a sandboxed agent may do in a directory and which paths its profile denies. */

/** The access nono reports, in its own spelling; `none` when no grant covers the directory. */
export type NonoAccessLevel = "none" | "read" | "write" | "read+write";

export interface NonoDirectoryAccess {
  readonly access: NonoAccessLevel;
  /** The resolved profile's denied paths as nono writes them, patterns included. */
  readonly deniedPaths: readonly string[];
}

export interface NonoQueryOptions {
  readonly signal?: AbortSignal;
  /** The time by which the agent must be ready to start, in epoch milliseconds. */
  readonly deadline: number;
}

const NONO_QUERY_TIMEOUT_MS = 10_000;

/** Rejects when either answer cannot be obtained or understood. */
export async function readNonoDirectoryAccess(
  nonoCommand: PluginLaunchWrap,
  directory: DirectoryPath,
  options: NonoQueryOptions,
): Promise<NonoDirectoryAccess> {
  const grants = grantArguments(nonoCommand);
  const run = (args: readonly string[]) =>
    runNono(nonoCommand[0], args, {
      signal: options.signal,
      cwd: directory,
      timeout: hostCommandTimeoutMs(NONO_QUERY_TIMEOUT_MS, options.deadline),
    });
  const [why, manifest] = await Promise.all([
    run(["why", "--json", ...grants, "--path", directory, "--op", "readwrite"]),
    run(["profile", "show", OPENCODE_PACK, "--format", "manifest"]),
  ]);
  return {
    access: parseAccessLevel(why.stdout),
    deniedPaths: parseDeniedPaths(manifest.stdout),
  };
}

/** The profile and grant arguments of a `nono run --silent ... --` command. */
function grantArguments(nonoCommand: PluginLaunchWrap): readonly string[] {
  if (
    nonoCommand[1] !== "run" ||
    nonoCommand[2] !== "--silent" ||
    nonoCommand.at(-1) !== "--"
  ) {
    throw new Error("the agent is not started through nono run");
  }
  return nonoCommand.slice(3, -1);
}

/** An answer that names no known level is not understood, so it cannot pass as granted. */
function parseAccessLevel(stdout: string): NonoAccessLevel {
  const answer: unknown = JSON.parse(stdout);
  if (!isRecord(answer)) throw new Error("nono why did not answer with an object");
  if (answer["status"] === "allowed") return knownAccessLevel(answer["access"]);
  if (answer["status"] !== "denied") {
    throw new Error("nono why reported no allowed or denied status");
  }
  const capability = answer["matching_capability"];
  if (!isRecord(capability)) return "none";
  const access = knownAccessLevel(capability["access"]);
  if (access === "read+write") throw new Error("nono why denied access it reports as granted");
  return access;
}

function knownAccessLevel(access: unknown): NonoAccessLevel {
  if (access === "read" || access === "write" || access === "read+write") return access;
  throw new Error(`nono why reported an unknown access level "${String(access)}"`);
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

`src/runtime-security/error-code.ts`:

```ts
/** Reads the code Node.js attaches to a system error, such as `ENOENT`. */

export function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}
```

`docker-access/resolved-path.ts`:

```ts
import { parseAbsolutePath, type AbsolutePath } from "../absolute-path.ts";

/** An absolute, normalised host path with its symlinks followed; it may not exist. */

declare const resolvedPathBrand: unique symbol;

export type ResolvedPath = AbsolutePath & { readonly [resolvedPathBrand]: "ResolvedPath" };

/** A normalised absolute path, or `null`; the caller vouches that symlinks were followed. */
export function parseResolvedPath(value: unknown): ResolvedPath | null {
  return typeof value === "string" && parseAbsolutePath(value) === value
    ? (value as ResolvedPath)
    : null;
}
```

`docker-access/symlink-resolution.ts`:

```ts
import { readlink, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseAbsolutePath, type AbsolutePath } from "../absolute-path.ts";
import { hasErrorCode } from "../error-code.ts";
import { parseResolvedPath, type ResolvedPath } from "./resolved-path.ts";

/** Resolves a host path with every symlink followed, also when the path does not exist. */

export interface SymlinkResolution {
  readonly path: ResolvedPath;
  readonly exists: boolean;
}

const MAXIMUM_FOLLOWED_LINKS = 40;

/**
 * Follows symlinks, including ones whose target is missing. For a
 * missing path the nearest existing parent is resolved. Rejects for loops, a file used as a
 * directory, and unreadable parents.
 */
export function resolveSymlinks(path: AbsolutePath): Promise<SymlinkResolution> {
  return resolveFrom(path, 0);
}

async function resolveFrom(path: AbsolutePath, followed: number): Promise<SymlinkResolution> {
  try {
    return { path: resolved(await realpath(path)), exists: true };
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) throw error;
  }
  const parent = absolute(dirname(path));
  if (parent === path) return { path: resolved(path), exists: false };
  const holder = await resolveFrom(parent, followed);
  const candidate = absolute(join(holder.path, basename(path)));
  const target = await linkTargetOf(candidate);
  if (target === null) return { path: resolved(candidate), exists: false };
  if (followed >= MAXIMUM_FOLLOWED_LINKS) {
    throw new Error(`too many symbolic links at ${candidate}`);
  }
  return resolveFrom(absolute(resolve(holder.path, target)), followed + 1);
}

/** The target of the symlink at `path`, or `null` when there is no symlink there. */
async function linkTargetOf(path: AbsolutePath): Promise<string | null> {
  try {
    return await readlink(path);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT") || hasErrorCode(error, "EINVAL")) return null;
    throw error;
  }
}

function resolved(path: string): ResolvedPath {
  const parsed = parseResolvedPath(path);
  if (parsed === null) throw new Error(`"${path}" is not a normalised absolute path`);
  return parsed;
}

function absolute(path: string): AbsolutePath {
  const parsed = parseAbsolutePath(path);
  if (parsed === null) throw new Error(`"${path}" is not an absolute path`);
  return parsed;
}
```

- [ ] **Step 6: Create the judgement modules**

`docker-workspace-mounts/denied-paths-in-workspace.ts`:

```ts
import { parseAbsolutePath, isPathWithin, type AbsolutePath } from "../../absolute-path.ts";
import { describeError } from "../../error-description.ts";
import { hasErrorCode } from "../../error-code.ts";
import { resolveSymlinks } from "../symlink-resolution.ts";

/** Finds a path nono denies that would be exposed by mounting the workspace directory. */

const FIRST_WILDCARD = /[*?[{]/;

/**
 * The first denied path or pattern that reaches into the workspace directory, or `null`. Rejects
 * when a denied path cannot be resolved, because it may lead into the workspace directory.
 */
export async function findDeniedPathInWorkspace(
  deniedPaths: readonly string[],
  workspaceDirectory: AbsolutePath,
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
async function reachesInto(denied: string, workspaceDirectory: AbsolutePath): Promise<boolean> {
  const wildcard = denied.search(FIRST_WILDCARD);
  const judged = parseAbsolutePath(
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
  } catch (error) {
    // Nothing can exist below a file, so only the written form matters.
    if (hasErrorCode(error, "ENOTDIR")) return [written];
    throw new Error(`the denied path "${written}" cannot be resolved: ${describeError(error)}`);
  }
}
```

`docker-workspace-mounts/mount-permission-check.ts`:

```ts
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { describeError } from "../../error-description.ts";
import type { DirectoryPath } from "../../profile-application/directory-path.ts";
import {
  readNonoDirectoryAccess,
  type NonoQueryOptions,
} from "../../profile-application/nono-directory-access.ts";
import { findDeniedPathInWorkspace } from "./denied-paths-in-workspace.ts";
import type { MountPermission } from "./mount-permission.ts";
import {
  readWorkspaceDirectoryIdentity,
  type WorkspaceDirectoryIdentity,
} from "./workspace-directory-identity.ts";

/** Checks with nono whether an agent may use Docker workspace mounts. */

/** Never rejects: whatever cannot be determined becomes the reason mounts are refused. */
export async function checkMountPermission(
  workspaceDirectory: DirectoryPath,
  nonoCommand: PluginLaunchWrap,
  options: NonoQueryOptions,
): Promise<{
  readonly identity: WorkspaceDirectoryIdentity | null;
  readonly permission: MountPermission;
}> {
  const identity = await readWorkspaceDirectoryIdentity(workspaceDirectory);
  const reason =
    identity === null
      ? `the workspace directory "${workspaceDirectory}" could not be identified`
      : await refusalReason(workspaceDirectory, nonoCommand, options);
  return {
    identity,
    permission:
      reason === null ? { allowed: true, workspaceDirectory } : { allowed: false, reason },
  };
}

async function refusalReason(
  workspaceDirectory: DirectoryPath,
  nonoCommand: PluginLaunchWrap,
  options: NonoQueryOptions,
): Promise<string | null> {
  try {
    const { access, deniedPaths } = await readNonoDirectoryAccess(
      nonoCommand,
      workspaceDirectory,
      options,
    );
    if (access !== "read+write") {
      return `nono grants ${access === "none" ? "no" : access} access to the workspace directory "${workspaceDirectory}", and read+write is needed`;
    }
    const denied = await findDeniedPathInWorkspace(deniedPaths, workspaceDirectory);
    return denied === null
      ? null
      : `the nono profile denies "${denied}", which reaches into the workspace directory "${workspaceDirectory}"`;
  } catch (error) {
    return `nono's rules for the workspace directory could not be determined: ${describeError(error)}`;
  }
}
```

- [ ] **Step 7: Run the tests**

Run: `node --test test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`
Expected: PASS, 12 tests

- [ ] **Step 8: Check against the real nono**

Run from the repository root:

```bash
nono why --json --profile nolabs-ai/opencode --workdir "$PWD" --allow "$PWD" --path "$PWD" --op readwrite
nono profile show nolabs-ai/opencode --format manifest | head -20
```

Expected: `"status": "allowed"` with `"access": "read+write"`, and a JSON manifest. The `access` field was observed on nono 0.84.0 only; the integration suite confirms it on its pinned 0.83.0. If `nono` is not installed, report this step as not run.

- [ ] **Step 9: Verify and commit**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass

```bash
git add src/runtime-security test/runtime-security
git commit -m "Check with nono whether an agent may mount its workspace (#24)"
```
