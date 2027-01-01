import { readdir, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

// Creates the published package manifest and collects the license notices for every npm package
// esbuild bundles into the entrypoint.

export function createPublishedManifest(rootManifest) {
  return {
    name: rootManifest.name,
    version: rootManifest.version,
    description: rootManifest.description,
    license: rootManifest.license,
    repository: rootManifest.repository,
    type: rootManifest.type,
    publishConfig: { access: "public" },
  };
}

export async function collectThirdPartyNotices(metafile, repositoryRoot, publishedManifest) {
  const packageDirectories = findBundledPackages(metafile, repositoryRoot);
  const entries = [];
  const failures = [];

  for (const packageDirectory of packageDirectories) {
    const manifest = await readPackageManifest(packageDirectory, failures);
    if (manifest === null) {
      continue;
    }
    const licenseFileName = await findLicenseFileName(packageDirectory);
    if (licenseFileName === null) {
      failures.push(`${manifest.name}@${manifest.version} has no license file`);
      continue;
    }
    const licenseText = await readFile(join(packageDirectory, licenseFileName), "utf8");
    entries.push({ name: manifest.name, version: manifest.version, licenseText });
  }

  if (failures.length > 0) {
    throw new Error(`Cannot collect third-party notices: ${failures.join("; ")}`);
  }

  entries.sort(compareNoticeEntries);

  const header = `Third-party notices for ${publishedManifest.name} ${publishedManifest.version}`;
  const notices = [header];
  for (const entry of entries) {
    notices.push(`${entry.name}@${entry.version}\n\n${entry.licenseText}`);
  }
  const body = notices.join("\n\n");
  return body.endsWith("\n") ? body : `${body}\n`;
}

function findBundledPackages(metafile, repositoryRoot) {
  const packageDirectories = new Set();
  for (const inputPath of Object.keys(metafile.inputs)) {
    const absolutePath = resolve(repositoryRoot, inputPath);
    const packageDirectory = bundledPackageDirectoryForInputPath(absolutePath);
    if (packageDirectory !== null) {
      packageDirectories.add(packageDirectory);
    }
  }
  return [...packageDirectories].sort();
}

// Returns the node_modules package directory that owns a bundled input's absolute path, handling
// @scope/name packages, or null when the path is not under a node_modules directory.
function bundledPackageDirectoryForInputPath(absolutePath) {
  const segments = absolutePath.split(sep);
  const nodeModulesIndex = segments.lastIndexOf("node_modules");
  if (nodeModulesIndex === -1) {
    return null;
  }
  const nameSegment = segments[nodeModulesIndex + 1];
  if (nameSegment === undefined) {
    return null;
  }

  let nameSegments;
  if (nameSegment.startsWith("@")) {
    const scopedNameSegment = segments[nodeModulesIndex + 2];
    if (scopedNameSegment === undefined) {
      return null;
    }
    nameSegments = [nameSegment, scopedNameSegment];
  } else {
    nameSegments = [nameSegment];
  }

  const packagePrefix = segments.slice(0, nodeModulesIndex + 1).join(sep);
  return join(packagePrefix, ...nameSegments);
}

async function readPackageManifest(packageDirectory, failures) {
  const manifestPath = join(packageDirectory, "package.json");
  try {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
      failures.push(`${packageDirectory} has an unreadable manifest: missing name or version`);
      return null;
    }
    return { name: manifest.name, version: manifest.version };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    failures.push(`${packageDirectory} has an unreadable manifest: ${reason}`);
    return null;
  }
}

async function findLicenseFileName(packageDirectory) {
  const directoryEntries = await readdir(packageDirectory, { withFileTypes: true });
  const fileNames = directoryEntries
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) => entry.name);

  const licenseNames = fileNames
    .filter((fileName) => /^licen[cs]e/i.test(fileName))
    .sort(compareLicenseFileNames);
  if (licenseNames.length > 0) {
    return licenseNames[0];
  }

  const copyingNames = fileNames
    .filter((fileName) => /^copying/i.test(fileName))
    .sort(compareLicenseFileNames);
  return copyingNames.length > 0 ? copyingNames[0] : null;
}

function compareNoticeEntries(left, right) {
  const byName = compareText(left.name, right.name);
  return byName !== 0 ? byName : compareText(left.version, right.version);
}

function compareLicenseFileNames(left, right) {
  const byLowerCase = compareText(left.toLowerCase(), right.toLowerCase());
  return byLowerCase !== 0 ? byLowerCase : compareText(left, right);
}

function compareText(left, right) {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}
