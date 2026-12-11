# Task 04: Name the missing-pack scenario and drop version assertions

**Objective:** Give the missing-pack scenario specific names and remove every exact tool-version
assertion and literal from the integration test code, leaving the Dockerfile as the single pin.

**Findings / requirement IDs:** F6, F3; N07, N08, N11. Decision D1.

**Dependencies:** Task 03 (module renames; line numbers below are from before Task 03 — locate by
symbol).

## Files

- `test/integration/scenarios/missing-pack.ts` → `git mv` to `scenarios/missing-nono-pack.ts`
- `test/integration/profile-application.test.ts` (import and step title)
- `test/integration/support/environment.ts`
- `test/integration/support/sandboxed-turn.ts` (comment only; formerly `timeline.ts:52-53`)
- the Paseo OpenCode plugin support module (comment only; formerly `constants.ts:39`)

Do not modify `test/integration/Dockerfile`: its version pins are the single source of truth. Do not
modify `src/**`, docs or plans.

## Steps

- [ ] Rename the export `scenarioMissingPack` → `scenarioMissingNonoPack` (maintainer's suggestion).
  Rename the file-local `expectAgentCreationFailure` (currently `:96`) →
  `createAgentExpectingMissingPackFailure`; it expects creation to fail because the pack is missing,
  and it is not exported. Update the JSDoc of the scenario (it says "restores the pinned pack") to
  "restores the pack that was installed before removal".
- [ ] In `environment.ts`, delete `verifyToolVersions` and its call in `createEnvironment`
  (formerly `:34` and `:53-66`), together with its JSDoc claim "Verifies the pinned toolchain". Keep
  the tool-availability facts the suite needs by other means: the existing `logEffectivePackPolicy`
  call and the real turn already fail when a tool is missing. Do not replace the asserts with another
  version check.
- [ ] In the missing-pack scenario, replace the hardcoded `nolabs-ai/opencode@0.4.2`
  (`restoreOpenCodePack`, formerly `:76`) with the pack version recorded before removal: read it from
  `nono list --installed --json` (parse the JSON; locate the `nolabs-ai/opencode` entry; fail with a
  clear message if it is absent or has no version) before `nono remove`, pass it to
  `restoreOpenCodePack`, and restore with `nono pull nolabs-ai/opencode@<recorded version>`. Keep the
  `nono profile show nolabs-ai/opencode --json` usability check after restore. Record the exact JSON
  shape you observed in the task report; do not guess field names.
- [ ] Remove the "pinned Paseo 0.18.2 / OpenCode 2.3.2" wording from the two comments named above,
  keeping the part that explains why the assertion is shaped as it is.
- [ ] Update the import and the step title in `profile-application.test.ts` for the renamed scenario.
- [ ] Run `grep -rn "2\.3\.2\|0\.83\.0\|0\.18\.2\|0\.4\.2" test` and confirm the only hits are in
  `test/integration/Dockerfile`.

## Verification

1. `pnpm run typecheck` — exit 0.
2. `pnpm test` — all pass; the count is unchanged.
3. `pnpm build`, then `pnpm test:integration` — exit 0; record counts. The missing-pack step must
   still prove the refusal, no replacement server, and restoration. If Docker is unavailable, report
   the exact command and exit code as unavailable; do not claim success.

## Commit

```text
refactor: name the missing-pack scenario and keep version pins in the Dockerfile
```
