import assert from "node:assert/strict";
import { isAbsolute, relative, sep } from "node:path";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import { asRecord, escapeRegExp, execInContainer } from "./commands.ts";
import { GIT_COMMON_DIRECTORY, WORKTREE } from "./fixture-worktree.ts";
import { PASEO_HOME, USER_HOME } from "./paseo-daemon.ts";
import { OPENCODE_RUNTIME_DIRECTORY, type PaseoPluginAssetProbe } from "./paseo-opencode-plugin.ts";

export interface LaunchGrants {
  readonly command: string;
  readonly readOnlyLaunchGrants: readonly string[];
  readonly writeGrants: readonly string[];
}

/**
 * Records the effective pack policy and expands the home-related groups, rejecting any grant that
 * is the Paseo home, contains it (for example `/home/paseo`), or sits beneath it.
 */
export async function logEffectivePackPolicy(
  t: TestContext,
  container: StartedTestContainer,
): Promise<void> {
  const shown = await execInContainer(container, [
    "nono",
    "profile",
    "show",
    "nolabs-ai/opencode",
    "--json",
  ]);
  assert.equal(shown.exitCode, 0, `effective pack policy inspection failed: ${shown.stderr}`);
  const profile = asRecord(JSON.parse(shown.stdout));
  const filesystem = asRecord(profile["filesystem"]);
  t.diagnostic(
    `effective pack policy: ${JSON.stringify({
      paseoHome: PASEO_HOME,
      runtimeDirectory: OPENCODE_RUNTIME_DIRECTORY,
      filesystem,
      includedGroups: asRecord(profile["groups"])["include"] ?? [],
    })}`,
  );
  assertPolicyDoesNotReferencePaseoHome(filesystem, "the installed pack filesystem policy");

  const expanded: Record<string, unknown> = {};
  for (const group of ["user_caches_linux", "node_runtime", "opencode_linux", "user_tools"]) {
    const result = await execInContainer(container, ["nono", "profile", "groups", group, "--json"]);
    assert.equal(result.exitCode, 0, `could not inspect policy group ${group}: ${result.stderr}`);
    const parsed: unknown = JSON.parse(result.stdout);
    assertPolicyDoesNotReferencePaseoHome(parsed, `policy group ${group}`);
    expanded[group] = parsed;
  }
  t.diagnostic(`expanded home policy groups: ${JSON.stringify(expanded)}`);
}

function assertPolicyDoesNotReferencePaseoHome(value: unknown, source: string): void {
  for (const path of collectPathStrings(value)) {
    const expanded = expandHome(path);
    assert.equal(
      isPathWithin(expanded, PASEO_HOME) || isPathWithin(PASEO_HOME, expanded),
      false,
      `${source} already covers the Paseo home: ${path}`,
    );
  }
}

function collectPathStrings(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") {
    if (
      value.startsWith("/") ||
      value === "~" ||
      value.startsWith("~/") ||
      value === "$HOME" ||
      value.startsWith("$HOME/")
    ) {
      found.push(value);
    }
    return found;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPathStrings(item, found);
    return found;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) collectPathStrings(item, found);
  }
  return found;
}

function expandHome(path: string): string {
  if (path === "~" || path === "$HOME") return USER_HOME;
  if (path.startsWith("~/")) return `${USER_HOME}/${path.slice(2)}`;
  if (path.startsWith("$HOME/")) return `${USER_HOME}/${path.slice("$HOME/".length)}`;
  return path;
}

/**
 * Asserts that the captured launch grants bound the linked worktree's git access: a read-only
 * grant for exactly the OpenCode runtime directory; write grants for exactly the workspace,
 * `/tmp`, the git common directory's single read-write grant (which contains the git directory
 * under `worktrees/`), and the agent's buildx directory beneath the Paseo home, in launch order;
 * and no write grant that contains a read-only directory.
 */
export function assertLaunchGrants(grants: LaunchGrants, probe: PaseoPluginAssetProbe): void {
  const readOnlyDirectories = [probe.runtimeDirectory];
  assert.deepEqual(
    grants.readOnlyLaunchGrants,
    readOnlyDirectories,
    `the launch must add a read-only grant for the OpenCode runtime directory: ${grants.command}`,
  );
  assert.equal(
    grants.writeGrants.length,
    4,
    `expected write grants for the worktree, /tmp, the git common directory, and the agent's ` +
      `buildx directory: ${grants.command}`,
  );
  const [worktreeGrant, tmpGrant, gitCommonGrant, buildxGrant] = grants.writeGrants;
  assert.deepEqual(
    [worktreeGrant, tmpGrant, gitCommonGrant],
    [WORKTREE, "/tmp", GIT_COMMON_DIRECTORY],
    `unexpected write grants: ${grants.command}`,
  );
  assert.match(
    buildxGrant ?? "",
    new RegExp(`^${escapeRegExp(PASEO_HOME)}/nono-paseo/docker/agents/[0-9a-f]{16}/buildx$`),
    `expected the agent's buildx directory as the fourth write grant: ${grants.command}`,
  );
  for (const writeGrant of grants.writeGrants) {
    for (const readOnlyDirectory of readOnlyDirectories) {
      assert.equal(
        isPathWithin(writeGrant, readOnlyDirectory),
        false,
        `the read-only directory ${readOnlyDirectory} overlaps the write grant ${writeGrant}`,
      );
    }
  }
  assert.equal(probe.runtimeDirectory, OPENCODE_RUNTIME_DIRECTORY);
}

/**
 * Runs a trusted-driver nono probe with the same profile and write grants as a launch of a
 * supported provider.
 */
export function runNonoProbe(
  container: StartedTestContainer,
  trailing: readonly string[],
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return execInContainer(container, [
    "nono",
    "run",
    "--silent",
    "--profile",
    "nolabs-ai/opencode",
    "--workdir",
    WORKTREE,
    "--allow",
    WORKTREE,
    "--allow",
    "/tmp",
    ...trailing,
  ]);
}

/** Reports whether `candidate` is `scope` itself or beneath it. */
export function isPathWithin(scope: string, candidate: string): boolean {
  const difference = relative(scope, candidate);
  if (difference === "") return true;
  return !isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`);
}
