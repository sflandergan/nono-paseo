# Task 03: Clarify package-contents names

**Objective:** One private helper and three tests say what they do and prove, so a reader does not
have to reverse-engineer intent from the bodies.

**Depends on:** None

**Files:**
- Modify: `scripts/package-contents.mjs` — the private helper at line 65 and its sole caller
- Test: `test/packaging/package-contents.test.mjs` — three test names (lines 54, 149, 177)

**Declarations:**

```js
// scripts/package-contents.mjs (private; sole caller findBundledPackages)
function bundledPackageDirectoryForInputPath(absolutePath)
```

**Flow:**

1. Rename `packageDirectoryFor` (`scripts/package-contents.mjs:65`) to
   `bundledPackageDirectoryForInputPath`, and update its only call site in `findBundledPackages`
   (line 57). Add a comment directly above the function stating its contract: it returns the
   `node_modules` package directory that owns a bundled input’s absolute path, handling
   `@scope/name` packages, or `null` when the path is not under a `node_modules` directory. Change
   no logic.
2. Rename the test at `test/packaging/package-contents.test.mjs:54` to:

   ```js
   test("a private package's scripts and dependencies are excluded from its published manifest", () => {
   ```

   (This corrects the GitHub suggestion’s wording, which excluded the package instead of its
   fields — round plan D4. The assertions already prove `private`, `scripts`, `dependencies`, and
   `devDependencies` are absent and `publishConfig.access` is public; keep them unchanged.)
3. Rename the test at line 149 to:

   ```js
   test("two bundled files from one package produce a single notice, not one per file", async () => {
   ```

   It proves de-duplication in `findBundledPackages` (the `Set` at
   `scripts/package-contents.mjs:54,59`): two esbuild inputs from one package yield one notice.
   Keep both assertions (split count is 1; license text included) unchanged.
4. Rename the test at line 177 to:

   ```js
   test("a scoped bundled package is listed under its full scoped name, not truncated", async () => {
   ```

   It proves scoped-path handling (`scripts/package-contents.mjs:77-82`): the heading is the full
   `@example/scoped-tool@0.4.5` and never the bare `scoped-tool@`, plus the `COPYING` license-file
   fallback. Keep all three assertions unchanged. Do not merge this test with the line-149 one:
   de-duplication and scoped-name parsing are distinct behaviors.

**Test scenarios:**
- a private package's scripts and dependencies are excluded from its published manifest
- two bundled files from one package produce a single notice, not one per file
- a scoped bundled package is listed under its full scoped name, not truncated

**Constraints:**
- Renames and one contract comment only: no assertion, fixture, helper-logic, or export changes.
- Prettier scripts do not cover `.mjs` files; match the surrounding style by hand.
- The helper stays unexported; its only caller remains `findBundledPackages`.

**Verify:** `node --test test/packaging/package-contents.test.mjs` — all scenarios pass with the
new names. Then `pnpm test`. The scenarios are expected to pass against the current logic; if any
fails, report the defect instead of weakening an assertion.

**Commit:** `test: clarify package-contents names (#56)`
