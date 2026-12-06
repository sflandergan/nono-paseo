# Task 01: Scaffold package scripts and build pipeline

**Objective:** Add the pinned SDK/dev types, scoped test scripts, a shared temp-fixture helper, and a tested build function that emits only the Paseo runtime artifact.

**Files:**
- Modify: `package.json`
- Modify: `tsconfig.json`
- Create: `scripts/build.mjs`
- Create: `test/support/temp.ts`
- Test: `test/build.test.ts`

**Interfaces:**
- Consumes: the repo's existing pnpm/TypeScript/Node-test setup and the pinned versions from the spec.
- Produces: `buildArtifact({ outDir, sourceDir })` from `scripts/build.mjs`, returning the emitted directory; `makeTempDir(label)` and `removeTempDir(dir)` from `test/support/temp.ts`; `pnpm run build` emitting `dist/`; `pnpm test` scoped to unit tests only.

- [ ] **Step 1: Write the failing artifact test**

```ts
// test/build.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildArtifact } from "../scripts/build.mjs";
import { makeTempDir, removeTempDir } from "./support/temp.ts";

test("emits only the runtime entry, server modules, and manifest without bundling host SDK imports", async () => {
  const base = await makeTempDir("build-");
  try {
    const sourceDir = join(base, "source");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(
      join(sourceDir, "contribution.ts"),
      'import type { PluginServerContext } from "@getpaseo/plugin/server";\nexport function contribute(server: PluginServerContext) { return server; }\n',
    );
    await writeFile(join(sourceDir, "helper.ts"), "export const helper = 1;\n");
    const outDir = join(base, "dist");

    await buildArtifact({ outDir, sourceDir });

    assert.deepEqual((await readdir(outDir)).sort(), ["index.server.ts", "paseo-plugin.json", "server"]);
    assert.deepEqual(
      (await readdir(join(outDir, "server", "runtime-security", "profile-application"))).sort(),
      ["contribution.ts", "helper.ts"],
    );
    const entry = await readFile(join(outDir, "index.server.ts"), "utf8");
    assert.match(entry, /contribution\.ts/);
    const copied = await readFile(
      join(outDir, "server", "runtime-security", "profile-application", "contribution.ts"),
      "utf8",
    );
    assert.match(copied, /@getpaseo\/plugin\/server/);
    const manifest = JSON.parse(await readFile(join(outDir, "paseo-plugin.json"), "utf8"));
    assert.equal(manifest.id, "nono-paseo");
    assert.equal(manifest.requirements.paseo, ">=0.18.2");
  } finally {
    await removeTempDir(base);
  }
});
```

**Step 2: Run the test to verify it fails**

Run: `node --test test/build.test.ts`
Expected: FAIL because `scripts/build.mjs` and `test/support/temp.ts` do not exist.

**Step 3: Write the minimal implementation**

`test/support/temp.ts`:

```ts
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function makeTempDir(label: string): Promise<string> {
  const root = join(process.env.TMPDIR ?? tmpdir(), "nono-paseo");
  await mkdir(root, { recursive: true, mode: 0o700 });
  return mkdtemp(join(root, `${label}-`));
}

export async function removeTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
```

`scripts/build.mjs`:

```js
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SOURCE_DIR = join(ROOT, "src", "runtime-security", "profile-application");
const DEFAULT_OUT_DIR = join(ROOT, "dist");

const MANIFEST = {
  id: "nono-paseo",
  name: "nono-paseo",
  description: "Runs built-in OpenCode agents through the official nono OpenCode pack.",
  requirements: { paseo: ">=0.18.2" },
};

export async function buildArtifact({
  outDir = DEFAULT_OUT_DIR,
  sourceDir = DEFAULT_SOURCE_DIR,
} = {}) {
  const output = resolve(outDir);
  const source = resolve(sourceDir);
  const modules = (await readdir(source)).filter((name) => name.endsWith(".ts")).sort();
  if (modules.length === 0) {
    throw new Error(`No runtime modules found in ${source}.`);
  }

  await rm(output, { recursive: true, force: true });
  const serverDir = join(output, "server", "runtime-security", "profile-application");
  await mkdir(serverDir, { recursive: true });
  for (const name of modules) {
    await cp(join(source, name), join(serverDir, name));
  }

  await writeFile(
    join(output, "index.server.ts"),
    [
      'import { contribute } from "./server/runtime-security/profile-application/contribution.ts";',
      "",
      "export default contribute;",
      "",
    ].join("\n"),
  );
  await writeFile(join(output, "paseo-plugin.json"), `${JSON.stringify(MANIFEST, null, 2)}\n`);
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = await buildArtifact();
  console.log(`Built plugin artifact at ${directory}`);
}
```

`package.json` (replace its scripts/devDependencies; keep the existing identity fields):

```json
{
  "name": "nono-paseo",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@12.21.0",
  "scripts": {
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "test": "node --test test/build.test.ts test/runtime-security",
    "build": "node scripts/build.mjs",
    "test:integration": "node --test test/integration/transport.test.mjs test/integration/daemon.test.mjs"
  },
  "devDependencies": {
    "@getpaseo/client": "0.18.2",
    "@getpaseo/plugin": "0.18.2",
    "@types/node": "^22.0.0",
    "typescript": "^7.0.2"
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "noEmit": true,
    "skipLibCheck": true,
    "strict": true,
    "types": ["node"],
    "allowImportingTsExtensions": true
  },
  "include": ["src/**/*.ts", "test/build.test.ts", "test/runtime-security/**/*.ts", "test/support/**/*.ts"]
}
```

`allowImportingTsExtensions` is required because Node 26 runs the `.ts` files directly while `tsc --noEmit` uses NodeNext resolution. Scoping `pnpm test` to explicit paths prevents the Docker suites under `test/integration/` from running in the unit gate; bare `node --test` discovers everything under `test/`.

**Step 4: Run the test to verify it passes**

Run: `pnpm install && node --test test/build.test.ts && pnpm run typecheck`
Expected: the artifact test passes with the exact file list and manifest; typecheck passes. `pnpm run build` is not executed here because the real source modules arrive in Tasks 02–04; it becomes part of the gate in Task 04.

**Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml tsconfig.json scripts/build.mjs test/support/temp.ts test/build.test.ts
git commit -m "chore: scaffold scoped scripts and runtime-only artifact build"
```
