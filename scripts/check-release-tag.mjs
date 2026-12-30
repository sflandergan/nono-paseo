import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Checks that a release tag names the version in the root package.json before a release stages.

const releaseVersionPattern = /^\d+\.\d+\.\d+$/;

export function releaseTagMatchesVersion(tag, version) {
  if (typeof tag !== "string" || typeof version !== "string") {
    return false;
  }
  if (!releaseVersionPattern.test(version)) {
    return false;
  }
  return tag === `v${version}`;
}

if (isMainModule()) {
  process.exitCode = main(process.argv.slice(2));
}

function isMainModule() {
  const entryPath = process.argv[1];
  return entryPath !== undefined && resolve(entryPath) === fileURLToPath(import.meta.url);
}

function main(args) {
  const [tag, version] = args;
  if (tag === undefined || version === undefined) {
    console.error("Usage: node scripts/check-release-tag.mjs <tag> <version>");
    return 1;
  }
  if (releaseTagMatchesVersion(tag, version)) {
    return 0;
  }
  if (!releaseVersionPattern.test(version)) {
    console.error(
      `Package version "${version}" is not MAJOR.MINOR.PATCH; no release tag can match`,
    );
    return 1;
  }
  console.error(
    `Release tag "${tag}" does not match package version "${version}"; expected tag "v${version}"`,
  );
  return 1;
}
