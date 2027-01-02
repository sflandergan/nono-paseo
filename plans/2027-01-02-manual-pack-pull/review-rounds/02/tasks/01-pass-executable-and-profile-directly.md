# Task 01: Pass the nono executable and profile directly

**Objective:** The entrypoint resolves the nono executable and the profile itself and passes both to
`applyProfile`, which requires them. Openings behave as before.

**Depends on:** None

**Files:**
- Modify: `src/index.server.ts` — prepares the profile before opening Docker access
- Modify: `src/runtime-security/profile-application/apply-profile.ts` — builds the launch from the
  supplied executable and profile
- Delete: `src/runtime-security/profile-application/prepared-profile.ts`
- Test: `test/runtime-security/profile-application/apply-profile.test.ts`
- Test: `test/runtime-security/plugin-entrypoint.test.ts`

**Declarations:**

```ts
// apply-profile.ts; `deadline`, `logger`, `platform`, and `preparedProfile` are removed
export interface ApplyProfileOptions {
  readonly docker: AgentLaunchDockerAccess | null;
  readonly nonoExecutable: FilePath;
  readonly profile: OpenCodeProfile;
  readonly scope?: DirectoryPath;
}
```

**Flow:**

```text
agent.open.before
├─► resolveProfileScope(request, context) → scope
├─► resolvePaseoHomeDirectory() → paseoHome
├─► findNonoExecutable() → nonoExecutable
├─► prepareOpenCodeProfile({ nonoExecutable, paseoHome, signal, deadline, logger }) → profile
│   └─▷ [nono] profile show nolabs-ai/opencode --json → usable, or the opening is refused
├─► DockerAccess.openAgent(agentId, context, deadline) → docker or null
├─► applyProfile(request, context, { docker, scope, nonoExecutable, profile }) → opening (modified)
└─► DockerAccess.prepareMounts(agentId, scope, wrap, { signal, deadline }) → void
```

1. `agent.open.before`: runs the steps in this order, so a refusal still creates no Docker state.
   Errors propagate unchanged.
2. `applyProfile`: uses the supplied executable and profile and never checks the pack. It still
   resolves the scope when omitted, and the OpenCode runtime directory itself.
3. Update the comments of `applyProfile` and its options: they no longer describe preparing the
   profile, checking the pack, or falling back after a failed profile-file write.

**Test scenarios:**

`test/runtime-security/profile-application/apply-profile.test.ts`:

- a launch uses the supplied OpenCode Playwright profile — replaces the macOS platform test; a
  supplied profile file path is the value after `--profile`
- a launch uses the supplied official OpenCode profile — replaces the Linux platform test
- the other scenarios keep their names and assertions and supply the executable and profile through
  one helper in this file; the two Paseo home refusals still hold, because `applyProfile` resolves
  the OpenCode runtime directory beneath the Paseo home

`test/runtime-security/plugin-entrypoint.test.ts`:

- a launch of a supported provider without a usable Docker daemon is unchanged and the reason is
  reported once (existing) — its direct `applyProfile` call supplies values from
  `findNonoExecutable` and `prepareOpenCodeProfile`
- a missing official OpenCode pack is refused before any Docker access is set up, and one opening
  checks the pack once (both existing, unchanged)

**Constraints:**
- Do not change messages, the check timeout, `prepare-opencode-profile.ts`, or `docker-access/`.
- Do not replace the deleted object with another one that groups the executable and profile.
- The platform choice stays covered by `prepare-opencode-profile.test.ts`.
- This is a refactoring, so no scenario fails before it.
- Follow `docs/CODING_GUIDELINES.md` and include the changed-code audit in the handoff report.

**Verify:** `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build && pnpm
test:integration` — all pass; `grep -rnE "preparedProfile|PreparedProfile|prepared-profile" src
test docs` returns no matches

**Commit:** `refactor: pass the nono executable and profile directly (#75)`
