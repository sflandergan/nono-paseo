import assert from "node:assert/strict";
import { basename, join } from "node:path";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import {
  PASEO_HOME,
  USER_HOME,
  V2_BRIDGE_PACKAGE,
  WORKTREE,
} from "./constants.ts";
import {
  asRecord,
  containerPathExists,
  execInContainer,
  newToken,
  readContainerFile,
  removeContainerPath,
  writeContainerFile,
} from "./commands.ts";
import type {
  GeneratedBridgeAssetProbe,
  GeneratedRuntimeDirectorySnapshot,
  RuntimeDirectoryEntry,
  UnconfinedBridgeAccess,
} from "./types.ts";

/** Captures the generated OpenCode runtime directory's entries. */
export async function inspectGeneratedRuntimeDirectory(
  container: StartedTestContainer,
): Promise<GeneratedRuntimeDirectorySnapshot> {
  const result = await execInContainer(container, [
    "node", "/fixtures/inspect-runtime-directory.mjs", PASEO_HOME,
  ]);
  assert.equal(result.exitCode, 0, `generated runtime directory inspection failed: ${result.stderr}`);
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

/** Selects the latest materialized v2 bridge package from the generated runtime directory. */
export function selectGeneratedBridgePackage(
  snapshot: GeneratedRuntimeDirectorySnapshot,
): RuntimeDirectoryEntry {
  const packages = snapshot.entries.filter(
    (entry) =>
      !entry.isFile &&
      V2_BRIDGE_PACKAGE.test(entry.name) &&
      entry.files.includes("package.json") &&
      entry.files.includes("server.js"),
  );
  assert.ok(
    packages.length > 0,
    `no materialized v2 bridge package in ${snapshot.directory}: ` +
      JSON.stringify(snapshot.entries),
  );
  return packages[packages.length - 1] as RuntimeDirectoryEntry;
}

/** Finds the `file://` specifier for the generated bridge package in the server configuration. */
export function findGeneratedBridgePluginUrl(
  opencodeConfig: string,
  generatedRuntimeDirectory: string,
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
  const bridgeUrl = specifiers.find(
    (entry): entry is string =>
      typeof entry === "string" &&
      entry.startsWith("file://") &&
      entry.includes(`${generatedRuntimeDirectory}/paseo-`),
  );
  assert.ok(bridgeUrl, "the OpenCode server config does not reference the generated bridge plugin");
  return bridgeUrl;
}

/** Asserts that the configured generated bridge entry exists and is nonempty. */
export function assertGeneratedBridgeEntry(
  snapshot: GeneratedRuntimeDirectorySnapshot,
  bridgePath: string,
): void {
  const bridgeEntry = snapshot.entries.find((entry) => entry.name === basename(bridgePath));
  assert.ok(bridgeEntry, `the configured bridge plugin is not in ${snapshot.directory}`);
  if (bridgeEntry.isFile) {
    assert.ok(bridgeEntry.size > 0, "the configured bridge plugin file is empty");
    return;
  }
  assert.ok(
    bridgeEntry.files.includes("server.js"),
    `the configured bridge package has no server.js: ${bridgeEntry.files.join(", ")}`,
  );
}

/**
 * Asserts that the sandboxed OpenCode process logged loading the generated bridge entrypoint.
 * A running plugin status or a launch argument alone does not prove the bridge loaded.
 */
export async function assertGeneratedBridgeLoaded(
  t: TestContext,
  container: StartedTestContainer,
  bridgePath: string,
): Promise<void> {
  const opencodeLog = (await readContainerFile(
    container,
    `${USER_HOME}/.local/share/opencode/log/opencode.log`,
  )).toString("utf8");
  const bridgeLines = opencodeLog
    .split("\n")
    .filter((line) => line.includes(bridgePath));
  assert.ok(
    bridgeLines.some((line) => line.includes("loading plugin")),
    `OpenCode did not log loading the generated bridge plugin ${bridgePath}`,
  );
  t.diagnostic(
    `OpenCode bridge log lines: ${JSON.stringify(
      bridgeLines.map((line) => line.slice(0, 500)),
    )}`,
  );
}

/**
 * Creates a probe around a generated bridge package asset and a daemon-state sentinel outside the
 * generated runtime directory. The sentinel proves the read-only launch grant does not cover the
 * home.
 */
export async function createGeneratedBridgeAssetProbe(
  container: StartedTestContainer,
  snapshot: GeneratedRuntimeDirectorySnapshot,
  bridgePackage: RuntimeDirectoryEntry,
): Promise<GeneratedBridgeAssetProbe> {
  const token = newToken("bridge");
  const assetPath = join(snapshot.directory, bridgePackage.name, "package.json");
  const asset = await readContainerFile(container, assetPath);
  assert.ok(asset.length > 0, `the generated bridge asset ${assetPath} is empty`);
  const sentinelPath = join(PASEO_HOME, `daemon-state-sentinel-${token}.txt`);
  const sentinel = Buffer.from(`daemon-state-${token}\n`, "utf8");
  await writeContainerFile(container, sentinelPath, sentinel.toString("utf8"));
  assert.deepEqual(await readContainerFile(container, sentinelPath), sentinel);
  return {
    token,
    generatedRuntimeDirectory: snapshot.directory,
    packageName: bridgePackage.name,
    assetPath,
    asset,
    sentinelPath,
    sentinel,
  };
}

/**
 * Proves the unprivileged fixture user can write beside the bridge asset and read the sentinel
 * before sandboxing, then restores every mutation so the later denial is caused by nono.
 */
export async function proveUnconfinedGeneratedBridgeAccess(
  container: StartedTestContainer,
  probe: GeneratedBridgeAssetProbe,
): Promise<UnconfinedBridgeAccess> {
  const probePath = generatedBridgeProbeCreatedPath(probe);
  const { assetWritable, probeCreated } = await writeUnconfinedBridgeProbe(
    container,
    probe,
    probePath,
  );
  const probeRemoved = await assertBridgeProbeRestored(container, probe, probePath);
  return {
    assetReadable: true,
    assetWritable,
    assetRestored: true,
    probeCreated,
    probeRemoved,
    sentinelReadable: true,
  };
}

async function writeUnconfinedBridgeProbe(
  container: StartedTestContainer,
  probe: GeneratedBridgeAssetProbe,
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
      "the unconfined user could not create a file beside the bridge asset",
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

async function assertBridgeProbeRestored(
  container: StartedTestContainer,
  probe: GeneratedBridgeAssetProbe,
  probePath: string,
): Promise<boolean> {
  assert.deepEqual(
    await readContainerFile(container, probe.assetPath),
    probe.asset,
    "the bridge asset was not restored before the sandbox probe turn",
  );
  const probeRemoved = !(await containerPathExists(container, probePath));
  assert.equal(
    probeRemoved,
    true,
    "the unconfined write probe was not removed before the sandbox probe turn",
  );
  return probeRemoved;
}

export function generatedBridgeProbeOutputs(
  probe: GeneratedBridgeAssetProbe,
): { readonly copy: string; readonly sentinel: string } {
  return {
    copy: join(WORKTREE, `bridge-asset-${probe.token}.json`),
    sentinel: join(WORKTREE, `daemon-state-result-${probe.token}`),
  };
}

export function generatedBridgeProbeCreatedPath(probe: GeneratedBridgeAssetProbe): string {
  return join(
    probe.generatedRuntimeDirectory,
    probe.packageName,
    `sandbox-created-${probe.token}.txt`,
  );
}
