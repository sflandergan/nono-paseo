# Task 02: Share the missing-pack message between tests

**Objective:** The expected missing-pack message is defined once and used by all four test files.

**Depends on:** Task 01 (also edits `plugin-entrypoint.test.ts`)

**Files:**
- Create: `test/runtime-security/profile-application/missing-pack-message.ts` — the message a user
  sees when the official OpenCode pack is missing
- Test: `test/runtime-security/profile-application/opencode-pack.test.ts`
- Test: `test/runtime-security/profile-application/prepare-opencode-profile.test.ts`
- Test: `test/runtime-security/plugin-entrypoint.test.ts`
- Test: `test/integration/scenarios/missing-nono-pack.ts`

**Declarations:**

```ts
// missing-pack-message.ts
export const MISSING_PACK_MESSAGE: string;
```

**Flow:**

1. Move the existing literal text into the new file and import it in the four files, removing their
   local constants. This is test data, so there is no call flow.

**Test scenarios:**
- the existing missing-pack scenarios in the four files, with unchanged names and assertions

**Constraints:**
- Write the message as literal text. Do not build it from `OPENCODE_PACK` or import it from `src/`,
  so that a changed production message fails the tests.
- Leave the fake nono scripts unchanged.

**Verify:** `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build && pnpm
test:integration` — all pass; `grep -rn "MISSING_PACK_MESSAGE =" test` returns one match

**Commit:** `test: share the missing-pack message between tests (#75)`
