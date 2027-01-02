# Task 03: Distinguish a failed check from a missing pack

**Objective:** The unit test for a failing nono profile check fails when that failure is reported
with the missing-pack message.

**Depends on:** None

**Files:**
- Test: `test/runtime-security/profile-application/opencode-pack.test.ts`

**Declarations:** None

**Flow:**

```text
checkOpenCodePack(nonoExecutable, { deadline }) → rejects with the unavailable message
└─▷ [nono] profile show nolabs-ai/opencode --json → exit 1, stderr "profile not found"
```

1. `checkOpenCodePack`: unchanged. nono's error does not name the pack, so the check reports the
   profile as unavailable, not the pack as missing.
2. In the existing test, additionally assert that the message matches
   `/is unavailable: profile not found/`. Keep the existing assertions.

**Test scenarios:**
- a failing nono profile check prevents an OpenCode launch (existing, stronger assertion)

**Constraints:**
- Do not change `src/`; the current behavior is correct, so the test passes as soon as it is
  written. To prove the assertion works, temporarily remove the `stderr.includes(OPENCODE_PACK)`
  condition from `isMissingPackMessage` in
  `src/runtime-security/profile-application/opencode-pack.ts`, confirm that this test fails, and
  restore the condition.

**Verify:** `pnpm run typecheck && node --experimental-import-text --test
test/runtime-security/profile-application/opencode-pack.test.ts && pnpm run format:check` — all
pass, and `git diff --stat src/` is empty

**Commit:** `test: tell a failed pack check from a missing pack (#75)`
