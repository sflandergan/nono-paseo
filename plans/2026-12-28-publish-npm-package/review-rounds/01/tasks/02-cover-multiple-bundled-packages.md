# Task 02: Cover multiple bundled packages

**Objective:** A test fails when the third-party notices leave out any bundled package after the
first.

**Depends on:** None

**Files:**
- Test: `test/packaging/package-contents.test.mjs` — one added scenario

**Declarations:** None

**Flow:**

1. Create two made-up packages with different names, versions, and license texts, using the existing
   `createFixture`, `writePackage`, and `metafileWithInputs` helpers.
2. List their bundled files in the metafile in reverse name order, then call
   `collectThirdPartyNotices`.
3. Assert that each `<name>@<version>` heading is followed by a blank line and that package's own
   license text, and that the alphabetically first package comes first.

**Test scenarios:**
- two bundled packages are both listed with their license texts, sorted by name

**Constraints:**
- This closes a coverage gap, not a known defect: the scenario is expected to pass against the
  current code. If it fails, report the defect instead of weakening the assertions.
- Do not change `scripts/package-contents.mjs`.
- Prettier scripts do not cover `.mjs` files; match the surrounding style by hand.

**Verify:** `node --test test/packaging/package-contents.test.mjs` — all scenarios pass. Then
`pnpm test`.

**Commit:** `test: require a notice for every bundled package (#56)`
