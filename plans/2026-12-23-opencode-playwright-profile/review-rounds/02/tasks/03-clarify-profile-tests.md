# Task 03: Clarify the profile tests

**Objective:** Make the profile tests say what the profile permits and what a failed write does, and
put `opencode-profile.ts` in the required order.

**Findings** (PR #49):
- F4, thread `5046137975`: "Why so vague? It adds the playwright chrome access"
- F4, thread `5046151849`: a suggested, shorter test name
- F5: exported types come before constants (`docs/CODING_GUIDELINES.md`, "File organisation")

**Files:**
- Modify: `src/runtime-security/profile-application/opencode-profile.ts`
- Modify: `test/runtime-security/profile-application/opencode-playwright-profile.test.ts`
- Modify: `test/runtime-security/profile-application/prepare-opencode-profile.test.ts`

**Dependencies:** Task 01, which also edits `prepare-opencode-profile.test.ts`.

## Constraints

- Do not change the profile, the rule, or any runtime behavior.
- Keep the assertions on the warning's path and cause; only that test's name gets shorter.

- [x] **Step 1: State and check the permission in the profile test**

In `opencode-playwright-profile.test.ts`, replace the first test with:

```ts
test("the OpenCode Playwright profile only adds permission to register Playwright's Chromium Mach services to the official OpenCode profile", () => {
  const { meta, ...policy } = OPENCODE_PLAYWRIGHT_PROFILE;

  assert.deepEqual(policy, {
    extends: [OPENCODE_PACK],
    unsafe_macos_seatbelt_rules: [
      String.raw`(allow mach-register (global-name-regex #"^(org\.chromium\.Chromium|com\.google\.chrome\.for\.testing)\.MachPortRendezvousServer\.[0-9]+$"))`,
    ],
  });
  // nono rejects a profile with unknown fields, so the name and description belong in `meta`.
  assert.deepEqual(Object.keys(meta).sort(), ["description", "name"]);
  assert.equal(meta.name, "opencode-playwright");
});
```

Leave the two tests that match service names unchanged.

- [x] **Step 2: Shorten the fallback test's name**

In `prepare-opencode-profile.test.ts`, rename "an opening on macOS that cannot write the profile
file warns once with the path and cause and uses the official OpenCode profile" to:

```text
an opening on macOS that cannot write the profile file warns once and uses the official OpenCode profile
```

- [x] **Step 3: Put the exported type first**

Below the header comment of `opencode-profile.ts`, order the declarations like this:

```ts
/** The official pack name or the canonical path of the plugin's OpenCode Playwright profile. */
export type OpenCodeProfile = typeof OPENCODE_PACK | FilePath;

export const OPENCODE_PACK = "nolabs-ai/opencode" as const;
```

- [x] **Step 4: Verify and commit**

```bash
pnpm run format
node --test test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/prepare-opencode-profile.test.ts
pnpm run typecheck
pnpm run format:check
git diff --check
```

Expected: every command exits 0, and formatting changed only this task's files.

```bash
git add src/runtime-security/profile-application/opencode-profile.ts test/runtime-security/profile-application/opencode-playwright-profile.test.ts test/runtime-security/profile-application/prepare-opencode-profile.test.ts
git commit -m "test: say what the OpenCode Playwright profile permits (#48)"
```

Expected: only these three files are committed.
