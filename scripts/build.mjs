import { copyFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distDirectory = join(repositoryRoot, "dist");

await rm(distDirectory, { recursive: true, force: true });
await mkdir(distDirectory);

await esbuild.build({
  entryPoints: [join(repositoryRoot, "src", "index.server.ts")],
  outfile: join(distDirectory, "index.server.ts"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  external: ["@getpaseo/*"],
});

await copyFile(
  join(repositoryRoot, "paseo-plugin.json"),
  join(distDirectory, "paseo-plugin.json"),
);
