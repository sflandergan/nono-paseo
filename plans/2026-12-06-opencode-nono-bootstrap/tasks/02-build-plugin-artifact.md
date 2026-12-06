# Task 02: Build the installable plugin

**Objective:** Produce a runtime-only Paseo artifact from the actual server entrypoint with a standard bundler.

**Dependencies:** Task 01. Read `../spec.md` sections “Source, tests, and installable artifact” and “Verification and evidence”, plus Paseo's public runtime contract.

## Files

- Modify `package.json` and `pnpm-lock.yaml`.
- Create `scripts/build.mjs` and `paseo-plugin.json`.
- Modify `.gitignore` to ignore generated `dist/` if it is not already ignored.
- Generate `dist/index.server.ts` and `dist/paseo-plugin.json`; do not commit generated output.

## Steps

- [ ] Add exact dev dependency `esbuild@0.28.2` and a `build` script invoking `node scripts/build.mjs`. Run `pnpm install`.
- [ ] Define the plugin manifest in `paseo-plugin.json` with ID `nono-paseo`, its user-facing name/description, and `requirements.paseo: ">=0.18.2"`.
- [ ] Write a fixed build script that clears only the repository's generated `dist/`, bundles `src/index.server.ts` into `dist/index.server.ts`, and copies the manifest. Use esbuild with `bundle: true`, `platform: "node"`, `format: "esm"`, `target: "node26"`, and `external: ["@getpaseo/*"]`. The output is JavaScript accepted by Paseo's TypeScript-named entrypoint. Leave Node built-ins external; disable source maps and minification. Do not create a second hand-written entrypoint or export a configurable build API.
- [ ] Build the real source. The artifact has only the bundled entry and manifest; no development dependencies, tests, fixtures, Docker tooling, or source checkout. Keep host-provided SDK modules external. Do not write a synthetic-source build suite; Task 03 checks this artifact's contents once and loads it through Paseo.

## Verification

```bash
pnpm run typecheck
pnpm test
pnpm run build
```

Require exit 0. Read the generated manifest and entry to confirm ID, supported Paseo minimum, default export, and absence of source-checkout imports. Repeat the build once to ensure a previous output can be replaced. Plugin installation, status, and runtime acceptance are performed inside Testcontainers in Task 03, after that harness exists.

## Commit

Stage only the owned package/build/manifest/ignore files and commit: `build: produce the installable nono-paseo artifact`.
