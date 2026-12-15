# 11 — Supported provider

**Objective:** The glossary defines **supported provider**, and the code uses it instead of
"covered".

**Branch:** `feature/14-docker-access`.

**Findings:** F14 (threads 4921583488, 4921566229). The documentation wording (thread 4906425330)
is task 14.

**Dependencies:** tasks 01–10. No behaviour change.

**Files:**
- `git mv src/runtime-security/covered-provider.ts src/runtime-security/supported-provider.ts`
- modify `src/runtime-security/profile-application/apply-profile.ts`, `src/index.server.ts`,
  `src/runtime-security/profile-application/nono.ts` (comments), Docker access lifecycle comments
  (`grep -rn -i covered src`)
- modify tests that mention it (`grep -rn -i covered test`)
- modify `docs/contexts/runtime-security/CONTEXT.md`

## Changes

- `supported-provider.ts` (header: "The providers whose agent launches this plugin sandboxes."):
  `OPENCODE_PROVIDER` stays; `isCoveredOpening(request)` becomes
  `isSupportedProvider(request: Pick<PluginSessionOpenRequest, "provider">): boolean`, with the
  same exact-match rule and doc comment reworded.
- `apply-profile.ts:41`: `if (!isSupportedProvider(request)) {` (operator's suggestion).
- Every "covered" in code comments and test titles becomes "supported" wording, for example
  "covered launches" → "launches of a supported provider".
- Glossary entry, after "Harness":

```markdown
**Supported provider**:
A Paseo agent provider whose launches this plugin sandboxes with nono; currently only OpenCode.
_Avoid_: Covered provider, covered opening
```

## Steps

- [ ] **Step 1:** Rename and reword; `grep -rn -i covered src test` prints nothing.
- [ ] **Step 2:** Add the glossary entry.
- [ ] **Step 3: Verify.** `pnpm run typecheck`, `pnpm test`, `pnpm run format`,
  `pnpm run format:check` exit 0.
- [ ] **Step 4: Commit.**
  ```bash
  git commit -m "refactor: name the sandboxed provider a supported provider" \
    -m "Covered was never defined in the glossary and readers could not tell what it meant."
  ```
