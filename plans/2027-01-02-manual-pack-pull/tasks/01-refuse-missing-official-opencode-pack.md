# Task 01: Refuse a missing official OpenCode pack instead of pulling it

**Objective:** A missing official OpenCode pack refuses the opening with the manual-pull
message after exactly one `nono profile show` inspection; no pull, recheck, or caching
remains, and every other check outcome is unchanged.

**Depends on:** None

**Files:**
- Modify: `src/runtime-security/profile-application/opencode-pack.ts` — owns the pack check;
  `ensureOpenCodePack` becomes `checkOpenCodePack` and the pull path is deleted
- Modify: `src/runtime-security/profile-application/prepare-opencode-profile.ts` — calls the
  renamed check before choosing or writing the platform profile
- Test: `test/runtime-security/profile-application/opencode-pack.test.ts`
- Test: `test/runtime-security/profile-application/prepare-opencode-profile.test.ts`

**Declarations:**

```ts
// opencode-pack.ts
export interface CheckOpenCodePackOptions {
  /** Aborts the check when Paseo cancels the opening. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

export async function checkOpenCodePack(
  nonoExecutable: FilePath,
  options: CheckOpenCodePackOptions,
): Promise<void>;

// prepare-opencode-profile.ts (fields unchanged; base type renamed)
export interface PrepareOpenCodeProfileOptions extends CheckOpenCodePackOptions {
  readonly nonoExecutable: FilePath;
  readonly paseoHome: DirectoryPath;
  readonly logger: PluginLogger;
  readonly platform?: NodeJS.Platform;
}
```

**Flow:**

```text
agent.open.before
└─► applyProfile(request) → request with wrap
    └─► prepareOpenCodeProfile(options) → OpenCodeProfile (modified)
        └─► checkOpenCodePack(nonoExecutable, { signal, deadline }) → void (modified)
            └─▷ [nono] profile show nolabs-ai/opencode --json → stdout description, or stderr/exit failure
```

1. `checkOpenCodePack`: runs exactly one `profile show` inspection (20-second cap bounded by
   the deadline; abort and deadline errors propagate as today). A usable description resolves.
   A missing pack (profile-not-found stderr naming the pack) throws exactly:
   `The official OpenCode pack "nolabs-ai/opencode" is not installed. Run "nono pull nolabs-ai/opencode" on the Paseo daemon's host as the user that runs the daemon, then open the agent again. The pull can run pack hooks and change your OpenCode configuration.`
   An unusable description or any other failure throws today's unusable/unavailable messages
   unchanged. Deleted with the pull: the shared in-flight pull promise, the pull timeout, the
   pull and recheck calls, and their helpers — every call inspects fresh, so after the user
   pulls the pack the next opening works without reloading the plugin.
2. `prepareOpenCodeProfile`: awaits the check first on every platform, so a missing pack
   refuses before the macOS profile file is written and no file is written on refusal. The
   rest is unchanged: on macOS it rewrites the OpenCode Playwright profile file and falls
   back to the official pack with one warning when only that write fails; elsewhere it
   returns `OPENCODE_PACK` and writes nothing. Its comments no longer say it ensures the pack.

**Test scenarios:**

`test/runtime-security/profile-application/opencode-pack.test.ts`:

- an installed official OpenCode pack passes the check without any other nono command —
  `profile show nolabs-ai/opencode --json` is the only nono call; replaces "checking the
  official OpenCode profile runs nono profile show" and "an installed official pack is not
  pulled"
- a missing official OpenCode pack is refused with the manual pull command — rejects with the
  exact message above, and `profile show` is the only nono call (no pull)
- after a missing official OpenCode pack is refused, the check passes once the pack is
  installed — first call rejects, then the pack appears and the next call resolves (no caching)
- a failing nono profile check prevents an OpenCode launch
- an unparsable profile description prevents an OpenCode launch
- an unresolved profile description prevents an OpenCode launch
- cancelling an OpenCode launch stops the prerequisite check
- an opening that is out of time is refused before nono runs — with a deadline in the past,
  rejects with today's hook-budget message and makes no nono call
- an installed but unusable official OpenCode profile is refused and no other nono command
  runs — replaces "an installed but unusable profile is not pulled"

Removed with the automatic pull: the pull-and-recheck, failed-pull, shared-pull, and
cancel-during-pull tests, and the fake nono's `pull` handling (a marker the test flips itself
may remain so the no-caching scenario can install the pack between calls).

`test/runtime-security/profile-application/prepare-opencode-profile.test.ts`:

- an opening on macOS uses a file that holds the OpenCode Playwright profile
- an edited OpenCode Playwright profile is restored by the next opening on macOS
- an opening on Linux uses the official OpenCode profile and writes no profile file
- an opening on macOS that cannot write the profile file warns once and uses the official
  OpenCode profile
- an opening on macOS checks that the official OpenCode pack is installed
- an opening on macOS with a missing official OpenCode pack is refused with the manual pull
  command and writes no profile file — replaces "an opening on macOS that cannot pull the
  missing official OpenCode pack is refused"; fake nono no longer handles `pull`; asserts the
  exact message, no warnings, and no profile file

Existing scenarios listed above without a replacement note stay, adapted only to the renamed
function.

**Constraints:**
- The missing-pack message is verbatim as in Flow step 1 (build it from `OPENCODE_PACK` so
  both quoted spots stay correct); assert it exactly in tests.
- Never run `nono pull`; never set `NONO_AUTO_MIGRATE` or add environment to the nono call.
- No caching or shared state between calls; concurrent openings each inspect independently.
- Unusable, unreadable, cancelled, and out-of-time behavior and message texts are unchanged
  from today.
- Update the file-purpose/JSDoc comments in both source files (no "ensures the pack" or
  automatic-pull wording), and write "official OpenCode pack" instead of "official pack" in the
  comments this task rewrites (`docs/contexts/runtime-security/CONTEXT.md`).
- Follow `docs/CODING_GUIDELINES.md` file organisation, and include the changed-code audit in
  the handoff report.

**Verify:** `pnpm run typecheck && node --experimental-import-text --test test/runtime-security/profile-application/opencode-pack.test.ts test/runtime-security/profile-application/prepare-opencode-profile.test.ts && pnpm run format:check` — all scenarios pass

**Commit:** `fix: refuse a missing official OpenCode pack instead of pulling it (#75)`
