import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// Resolves and validates the unpacked npm package that the integration suite installs.

const REPOSITORY_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DIST_DIR = join(REPOSITORY_ROOT, "dist");

/** Environment variable naming a directory with the plugin package already unpacked. */
const PACKAGE_DIRECTORY_VARIABLE = "NONO_PASEO_PACKAGE_DIR";

/** Files the built npm package contains, matching the output of scripts/build.mjs. */
export const PACKAGE_FILES: readonly string[] = [
  "LICENSE",
  "OVERVIEW.md",
  "README.md",
  "THIRD-PARTY-NOTICES",
  "index.server.ts",
  "package.json",
  "paseo-plugin.json",
];

/**
 * The directory holding the unpacked plugin package: the one named by PACKAGE_DIRECTORY_VARIABLE,
 * or dist/ packed and unpacked into a temporary directory removed after the test.
 */
export async function resolvePackageDirectory(t: TestContext): Promise<string> {
  const configured = process.env[PACKAGE_DIRECTORY_VARIABLE];
  if (configured !== undefined) {
    return configured;
  }
  const temporaryRoot = join(tmpdir(), "nono-paseo");
  mkdirSync(temporaryRoot, { recursive: true, mode: 0o700 });
  const workDirectory = mkdtempSync(join(temporaryRoot, "package-"));
  t.after(() => {
    rmSync(workDirectory, { recursive: true, force: true });
  });
  await execFileAsync("npm", ["pack", "--pack-destination", workDirectory], {
    cwd: DIST_DIR,
  });
  const tarball = readdirSync(workDirectory).find((entry) => entry.endsWith(".tgz"));
  if (tarball === undefined) {
    throw new Error(`npm pack wrote no tarball into ${workDirectory}`);
  }
  await execFileAsync("tar", ["-xzf", join(workDirectory, tarball), "-C", workDirectory]);
  return join(workDirectory, "package");
}

export function assertBuiltArtifact(packageDirectory: string): void {
  const entries = readdirSync(packageDirectory).sort();
  if (
    entries.length !== PACKAGE_FILES.length ||
    PACKAGE_FILES.some((fileName, index) => entries[index] !== fileName)
  ) {
    throw new Error(
      `package directory ${packageDirectory} must contain only ${PACKAGE_FILES.join(", ")}, got ${entries.join(", ") || "nothing"}`,
    );
  }
  const manifest = JSON.parse(
    readFileSync(join(packageDirectory, "paseo-plugin.json"), "utf8"),
  ) as {
    id?: unknown;
  };
  if (manifest.id !== "nono-paseo") {
    throw new Error(
      `paseo-plugin.json in ${packageDirectory} has unexpected id ${String(manifest.id)}`,
    );
  }
  assertArtifactIsNewerThanSources();
  assertPackagedEntrypointMatchesDist(packageDirectory);
}

const execFileAsync = promisify(execFile);

function assertArtifactIsNewerThanSources(): void {
  const artifact = join(DIST_DIR, "index.server.ts");
  const artifactMtime = statSync(artifact).mtimeMs;
  const newestSource = findNewestSourceFile();
  if (artifactMtime < newestSource.mtimeMs) {
    throw new Error(
      `dist/index.server.ts is older than ${newestSource.path}; rebuild with "pnpm run build" before installing`,
    );
  }
}

function findNewestSourceFile(): { readonly path: string; readonly mtimeMs: number } {
  let newest = { path: join(REPOSITORY_ROOT, "src"), mtimeMs: 0 };
  const pending = [newest.path];
  while (pending.length > 0) {
    const directory = pending.pop() as string;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      const mtimeMs = statSync(path).mtimeMs;
      if (mtimeMs > newest.mtimeMs) {
        newest = { path, mtimeMs };
      }
    }
  }
  return newest;
}

function assertPackagedEntrypointMatchesDist(packageDirectory: string): void {
  const packagedEntrypoint = join(packageDirectory, "index.server.ts");
  const builtEntrypoint = join(DIST_DIR, "index.server.ts");
  if (!readFileSync(packagedEntrypoint).equals(readFileSync(builtEntrypoint))) {
    throw new Error(
      `the packaged index.server.ts in ${packageDirectory} does not match ${builtEntrypoint}; rebuild the package`,
    );
  }
}
