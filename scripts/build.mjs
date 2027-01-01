import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { collectThirdPartyNotices, createPublishedManifest } from "./package-contents.mjs";

// Builds the publishable npm package in dist/: the bundled entrypoint, copied docs, generated
// manifest, and third-party notices.

const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distDirectory = join(repositoryRoot, "dist");

await rm(distDirectory, { recursive: true, force: true });
await mkdir(distDirectory);

const { metafile } = await esbuild.build({
  entryPoints: [join(repositoryRoot, "src", "index.server.ts")],
  outfile: join(distDirectory, "index.server.ts"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  external: ["@getpaseo/*"],
  metafile: true,
  absWorkingDir: repositoryRoot,
});
if (metafile === undefined) {
  throw new Error("esbuild did not return a metafile");
}

const rootManifest = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8"));
const publishedManifest = createPublishedManifest(rootManifest);
const thirdPartyNotices = await collectThirdPartyNotices(
  metafile,
  repositoryRoot,
  publishedManifest,
);

await writeFile(
  join(distDirectory, "package.json"),
  `${JSON.stringify(publishedManifest, null, 2)}\n`,
);
await writeFile(join(distDirectory, "THIRD-PARTY-NOTICES"), thirdPartyNotices);

for (const fileName of ["paseo-plugin.json", "OVERVIEW.md", "README.md", "LICENSE"]) {
  await copyFile(join(repositoryRoot, fileName), join(distDirectory, fileName));
}
