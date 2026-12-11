import assert from "node:assert/strict";
import { basename, join } from "node:path";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import {
  asRecord,
  containerPathExists,
  execInContainer,
  readContainerFile,
  removeContainerPath,
  writeContainerFile,
} from "./commands.ts";
import { uniqueName, WORKTREE } from "./fixture-worktree.ts";
import { PASEO_HOME, USER_HOME } from "./paseo-daemon.ts";

/** The OpenCode runtime directory beneath the Paseo home. */
export const OPENCODE_RUNTIME_DIRECTORY = join(PASEO_HOME, "runtime", "opencode");
export const PASEO_PLUGIN_PACKAGE = /^paseo-v2-[0-9a-f]{64}$/;

/**
 * Paseo's plugin tools that the current scripted turn must offer to the model.
 * These names were observed from the pinned Paseo 0.18.2 plugin; requiring several keeps the
 * assertion about plugin registration rather than a single incidental tool name.
 */
export const REQUIRED_PASEO_TOOLS = [
  "paseo_create_agent",
  "paseo_send_agent_prompt",
  "paseo_create_terminal",
] as const;

export interface RuntimeDirectoryEntry {
  readonly name: string;
  readonly size: number;
  readonly isFile: boolean;
  readonly files: readonly string[];
}

export interface OpenCodeRuntimeDirectorySnapshot {
  readonly directory: string;
  readonly entries: readonly RuntimeDirectoryEntry[];
  readonly error: string | null;
}

export interface PaseoPluginAssetProbe {
  readonly token: string;
  readonly runtimeDirectory: string;
  readonly packageName: string;
  readonly assetPath: string;
  readonly asset: Buffer;
  readonly sentinelPath: string;
  readonly sentinel: Buffer;
}

export interface PaseoPluginAccessOutsideSandbox {
  readonly assetReadable: boolean;
  readonly assetWritable: boolean;
  readonly assetRestored: boolean;
  readonly probeCreated: boolean;
  readonly probeRemoved: boolean;
  readonly sentinelReadable: boolean;
}

/** Captures the OpenCode runtime directory's entries. */
export async function inspectOpenCodeRuntimeDirectory(
  container: StartedTestContainer,
): Promise<OpenCodeRuntimeDirectorySnapshot> {
  const result = await execInContainer(container, [
    "node", "/fixtures/inspect-runtime-directory.mjs", PASEO_HOME,
  ]);
  assert.equal(result.exitCode, 0, `OpenCode runtime directory inspection failed: ${result.stderr}`);
  const record = asRecord(JSON.parse(result.stdout));
  assert.ok(typeof record["directory"] === "string");
  const entries = Array.isArray(record["entries"]) ? record["entries"] : [];
  return {
    directory: record["directory"] as string,
    entries: entries.map(parseRuntimeDirectoryEntry),
    error: typeof record["error"] === "string" ? record["error"] : null,
  };
}

function parseRuntimeDirectoryEntry(value: unknown): RuntimeDirectoryEntry {
  const item = asRecord(value);
  return {
    name: typeof item["name"] === "string" ? item["name"] : "",
    size: typeof item["size"] === "number" ? item["size"] : 0,
    isFile: item["isFile"] === true,
    files: Array.isArray(item["files"])
      ? item["files"].filter((file): file is string => typeof file === "string")
      : [],
  };
}

/** Selects the latest materialized Paseo plugin package from the OpenCode runtime directory. */
export function selectPaseoPluginPackage(
  snapshot: OpenCodeRuntimeDirectorySnapshot,
): RuntimeDirectoryEntry {
  const packages = snapshot.entries.filter(
    (entry) =>
      !entry.isFile &&
      PASEO_PLUGIN_PACKAGE.test(entry.name) &&
      entry.files.includes("package.json") &&
      entry.files.includes("server.js"),
  );
  assert.ok(
    packages.length > 0,
    `no materialized Paseo plugin package in ${snapshot.directory}: ` +
      JSON.stringify(snapshot.entries),
  );
  return packages[packages.length - 1] as RuntimeDirectoryEntry;
}

/** Finds the `file://` specifier for the Paseo plugin package in the server configuration. */
export function findPaseoPluginUrl(
  opencodeConfig: string,
  runtimeDirectory: string,
): string {
  const config = JSON.parse(opencodeConfig) as { plugin?: unknown; plugins?: unknown };
  const specifiers: unknown[] = [];
  if (Array.isArray(config.plugin)) {
    for (const entry of config.plugin) {
      specifiers.push(Array.isArray(entry) ? entry[0] : entry);
    }
  }
  if (Array.isArray(config.plugins)) {
    for (const entry of config.plugins) {
      specifiers.push(
        typeof entry === "object" && entry !== null && "package" in entry
          ? (entry as { package?: unknown }).package
          : entry,
      );
    }
  }
  const pluginUrl = specifiers.find(
    (entry): entry is string =>
      typeof entry === "string" &&
      entry.startsWith("file://") &&
      entry.includes(`${runtimeDirectory}/paseo-`),
  );
  assert.ok(pluginUrl, "the OpenCode server config does not reference the Paseo plugin");
  return pluginUrl;
}

/** Asserts that the configured Paseo plugin entry exists and is nonempty. */
export function assertPaseoPluginEntry(
  snapshot: OpenCodeRuntimeDirectorySnapshot,
  pluginPath: string,
): void {
  const pluginEntry = snapshot.entries.find((entry) => entry.name === basename(pluginPath));
  assert.ok(pluginEntry, `the configured Paseo plugin is not in ${snapshot.directory}`);
  if (pluginEntry.isFile) {
    assert.ok(pluginEntry.size > 0, "the configured Paseo plugin file is empty");
    return;
  }
  assert.ok(
    pluginEntry.files.includes("server.js"),
    `the configured Paseo plugin package has no server.js: ${pluginEntry.files.join(", ")}`,
  );
}

/**
 * Asserts that the sandboxed OpenCode process logged loading the Paseo plugin entrypoint.
 * A running plugin status or a launch argument alone does not prove the plugin loaded.
 */
export async function assertPaseoPluginLoaded(
  t: TestContext,
  container: StartedTestContainer,
  pluginPath: string,
): Promise<void> {
  const opencodeLog = (await readContainerFile(
    container,
    `${USER_HOME}/.local/share/opencode/log/opencode.log`,
  )).toString("utf8");
  const pluginLogLines = opencodeLog
    .split("\n")
    .filter((line) => line.includes(pluginPath));
  assert.ok(
    pluginLogLines.some((line) => line.includes("loading plugin")),
    `OpenCode did not log loading the Paseo plugin ${pluginPath}`,
  );
  t.diagnostic(
    `OpenCode Paseo plugin log lines: ${JSON.stringify(
      pluginLogLines.map((line) => line.slice(0, 500)),
    )}`,
  );
}

/**
 * Creates a probe around a Paseo plugin package asset and a daemon-state sentinel outside the
 * OpenCode runtime directory. The sentinel proves the read-only launch grant does not cover the
 * home.
 */
export async function createPaseoPluginAssetProbe(
  container: StartedTestContainer,
  snapshot: OpenCodeRuntimeDirectorySnapshot,
  pluginPackage: RuntimeDirectoryEntry,
): Promise<PaseoPluginAssetProbe> {
  const token = uniqueName("paseo-plugin");
  const assetPath = join(snapshot.directory, pluginPackage.name, "package.json");
  const asset = await readContainerFile(container, assetPath);
  assert.ok(asset.length > 0, `the Paseo plugin asset ${assetPath} is empty`);
  const sentinelPath = join(PASEO_HOME, `daemon-state-sentinel-${token}.txt`);
  const sentinel = Buffer.from(`daemon-state-${token}\n`, "utf8");
  await writeContainerFile(container, sentinelPath, sentinel.toString("utf8"));
  assert.deepEqual(await readContainerFile(container, sentinelPath), sentinel);
  return {
    token,
    runtimeDirectory: snapshot.directory,
    packageName: pluginPackage.name,
    assetPath,
    asset,
    sentinelPath,
    sentinel,
  };
}

/**
 * Proves the unprivileged fixture user can write beside the Paseo plugin asset and read the
 * sentinel before sandboxing, then restores every mutation so the later denial is caused by nono.
 */
export async function provePaseoPluginAccessOutsideSandbox(
  container: StartedTestContainer,
  probe: PaseoPluginAssetProbe,
): Promise<PaseoPluginAccessOutsideSandbox> {
  const probePath = paseoPluginProbeCreatedPath(probe);
  const { assetWritable, probeCreated } = await writeUnconfinedPaseoPluginProbe(
    container,
    probe,
    probePath,
  );
  const probeRemoved = await assertPaseoPluginProbeRestored(container, probe, probePath);
  return {
    assetReadable: true,
    assetWritable,
    assetRestored: true,
    probeCreated,
    probeRemoved,
    sentinelReadable: true,
  };
}

async function writeUnconfinedPaseoPluginProbe(
  container: StartedTestContainer,
  probe: PaseoPluginAssetProbe,
  probePath: string,
): Promise<{ readonly assetWritable: boolean; readonly probeCreated: boolean }> {
  const original = probe.asset.toString("utf8");
  const modified = `${original}\n/* unconfined-write-${probe.token} */\n`;
  let assetWritable = false;
  let probeCreated = false;
  try {
    assert.deepEqual(await readContainerFile(container, probe.assetPath), probe.asset);
    await writeContainerFile(container, probe.assetPath, modified);
    assetWritable = true;
    assert.deepEqual(
      await readContainerFile(container, probe.assetPath),
      Buffer.from(modified, "utf8"),
    );
    await writeContainerFile(container, probePath, `probe-${probe.token}\n`);
    probeCreated = await containerPathExists(container, probePath);
    assert.equal(
      probeCreated,
      true,
      "the unconfined user could not create a file beside the Paseo plugin asset",
    );
    assert.deepEqual(await readContainerFile(container, probe.sentinelPath), probe.sentinel);
  } finally {
    if (assetWritable) {
      await writeContainerFile(container, probe.assetPath, original);
    }
    await removeContainerPath(container, probePath).catch(() => undefined);
  }
  return { assetWritable, probeCreated };
}

async function assertPaseoPluginProbeRestored(
  container: StartedTestContainer,
  probe: PaseoPluginAssetProbe,
  probePath: string,
): Promise<boolean> {
  assert.deepEqual(
    await readContainerFile(container, probe.assetPath),
    probe.asset,
    "the Paseo plugin asset was not restored before the sandbox probe turn",
  );
  const probeRemoved = !(await containerPathExists(container, probePath));
  assert.equal(
    probeRemoved,
    true,
    "the unconfined write probe was not removed before the sandbox probe turn",
  );
  return probeRemoved;
}

export function paseoPluginProbeOutputs(
  probe: PaseoPluginAssetProbe,
): { readonly copy: string; readonly sentinel: string } {
  return {
    copy: join(WORKTREE, `paseo-plugin-asset-${probe.token}.json`),
    sentinel: join(WORKTREE, `daemon-state-result-${probe.token}`),
  };
}

export function paseoPluginProbeCreatedPath(probe: PaseoPluginAssetProbe): string {
  return join(
    probe.runtimeDirectory,
    probe.packageName,
    `sandbox-created-${probe.token}.txt`,
  );
}
