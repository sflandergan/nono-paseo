# Task 03 — Rename the no-GitHub-CLI-configuration test helper

**Objective:** Rename the test helper `hostGitHubCliConfigurationAbsent` to
`noGitHubCliConfiguration` so its name says it returns environment overrides, not a predicate
(optional improvement O1).

**Dependencies:** Task 02 (it removes a test that does not use the helper; the rename must not
touch that test, and the call sites below are the ones left after it).

**Files:**

- Modify: `test/runtime-security/profile-application/plugin-environment.ts` (definition)
- Modify: `test/runtime-security/profile-application/apply-profile.test.ts` (import and one call
  site in `withFixtureEnvironment`)
- Modify: `test/runtime-security/plugin-entrypoint.test.ts` (import and two call sites, in
  `openThroughContribution` and the direct `applyProfile` call)

**Context:** The helper returns `{ GH_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined, HOME:
home }`, spread into environment overrides so a login on the machine running the tests never varies
a launch. The new name follows the glossary term "GitHub CLI configuration directory" and avoids
the glossary's "gh config".

- [ ] **Step 1: Rename at the definition and every call site**

Replace every occurrence of `hostGitHubCliConfigurationAbsent` with `noGitHubCliConfiguration` in
the three files above. Keep its JSDoc in `plugin-environment.ts`; adjust only the identifier. If
Prettier reflows the import lines, run `pnpm run format` and keep only its changes to these files.

Do not edit anything under `plans/`; earlier plan files are history.

- [ ] **Step 2: Verify no old name remains in source**

```bash
grep -rn "hostGitHubCliConfigurationAbsent" test src
```

Expected: no output, exit code 1.

- [ ] **Step 3: Verify**

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
```

Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add test/runtime-security/profile-application/plugin-environment.ts \
  test/runtime-security/profile-application/apply-profile.test.ts \
  test/runtime-security/plugin-entrypoint.test.ts
git commit -m "Name the no-GitHub-CLI-configuration test helper after what it returns (#32)"
```
