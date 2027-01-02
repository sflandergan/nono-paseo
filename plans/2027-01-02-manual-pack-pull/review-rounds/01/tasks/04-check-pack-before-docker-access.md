# Task 04: Check the official OpenCode pack before opening Docker access

**Objective:** An opening refused by the nono or official OpenCode pack check creates no Docker
daemon proxy and no Docker files. Successful openings keep their launch arguments and environment.

**Depends on:** None

**Files:**
- Create: `src/runtime-security/profile-application/prepared-profile.ts` — finds nono, checks the
  official OpenCode pack, and prepares the platform's profile for one opening
- Modify: `src/runtime-security/profile-application/apply-profile.ts` — accepts the prepared
  profile, and prepares it itself when omitted
- Modify: `src/index.server.ts` — prepares the profile before opening Docker access
- Modify: `docs/ARCHITECTURE.md` — "Hook boundary" states the new order
- Test: `test/runtime-security/plugin-entrypoint.test.ts`

**Declarations:**

```ts
// prepared-profile.ts
export interface PreparedProfile {
  readonly nonoExecutable: FilePath;
  readonly profile: OpenCodeProfile;
}

export type CheckPackAndPrepareProfileOptions = Omit<
  PrepareOpenCodeProfileOptions,
  "nonoExecutable" | "paseoHome"
>;

export async function checkPackAndPrepareProfile(
  options: CheckPackAndPrepareProfileOptions,
): Promise<PreparedProfile>;

// apply-profile.ts, added to ApplyProfileOptions
/** The profile prepared for this opening; prepared from the other options when omitted. */
readonly preparedProfile?: PreparedProfile;
```

**Flow:**

```text
agent.open.before
├─► resolveProfileScope(request, context) → scope
├─► checkPackAndPrepareProfile({ signal, deadline, logger }) → PreparedProfile (new)
│   ├─► resolvePaseoHomeDirectory() → paseoHome
│   ├─► findNonoExecutable() → nonoExecutable
│   └─► prepareOpenCodeProfile(options) → OpenCodeProfile
│       └─▷ [nono] profile show nolabs-ai/opencode --json → usable, or the opening is refused
├─► DockerAccess.openAgent(agentId, context, deadline) → docker or null
├─► applyProfile(request, context, { docker, deadline, scope, logger, preparedProfile }) → opening (modified)
└─► DockerAccess.prepareMounts(agentId, scope, wrap, options) → void
```

1. `checkPackAndPrepareProfile`: takes over the Paseo home, nono executable, and profile steps from
   `applyProfile`, in the same order. A rejection propagates unchanged, so the hook ends before
   `openAgent` runs.
2. `applyProfile`: uses `preparedProfile` when supplied and otherwise calls `checkPackAndPrepareProfile`, as it
   does for `scope`. One opening runs the pack check once.
3. `openAgent`: unchanged. It still runs before the launch is built, because the launch needs the
   proxy socket, and it receives the same deadline, so a slow check leaves it less time.
4. In `docs/ARCHITECTURE.md`, describe the opening order as profile preparation with the pack
   check, then Docker access, then profile application.

**Test scenarios:**

`test/runtime-security/plugin-entrypoint.test.ts`:

- an opening with a missing official OpenCode pack is refused before any Docker access is set up —
  with a usable fake Docker daemon and a fake nono that reports the pack as missing, the opening
  rejects with the missing-pack message and `<PASEO_HOME>/nono-paseo` does not exist; fails before
  this fix
- an opening of a supported provider checks the official OpenCode pack once — the fake nono records
  its calls, and exactly one is `profile show nolabs-ai/opencode --json`

The existing entrypoint and `apply-profile.test.ts` scenarios stay unchanged and pass.

**Constraints:**
- Do not change the messages, the 20-second check timeout, or anything under `docker-access/`.
- Openings of other providers still return before any check.
- Checks that run later in `applyProfile`, such as the OpenCode runtime directory, stay where they
  are.
- The clean-up of archived agents' Docker objects starts in `openAgent`, so refused openings no
  longer start it; the next successful opening or archive does. This is accepted.
- Follow `docs/CODING_GUIDELINES.md` and include the changed-code audit in the handoff report.

**Verify:** `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build && pnpm
test:integration` — all pass

**Commit:** `fix: check the official OpenCode pack before opening Docker access (#75)`
