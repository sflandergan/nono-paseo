# Task 02: Rewrite the missing-pack integration scenario for a manual pull

**Objective:** The integration scenario proves that with the official OpenCode pack removed,
opening an agent is refused with the manual-pull message, the pack stays missing, and no
OpenCode server starts; then pulling the previously installed pack version in the container —
without reloading the plugin — lets the next opening run its server under nono. The pack is
restored even when a step fails.

**Depends on:** Task 01 (`checkOpenCodePack`)

**Files:**
- Modify: `test/integration/scenarios/missing-nono-pack.ts` — rewrites the automatic-pull
  scenario as refusal-then-manual-pull; reuses the existing support helpers in
  `test/integration/support/` (`agents.ts`, `commands.ts`,
  `opencode-server-processes.ts`) unchanged
- Modify: `test/integration/profile-application.test.ts` — renames the subtest that runs this
  scenario; its position in the suite stays

**Declarations:**

```ts
// unchanged entry point, same file
export async function scenarioMissingNonoPack(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void>;
```

**Flow:**

```text
scenarioMissingNonoPack(t, environment, agent)
├─▷ [container] nono remove nolabs-ai/opencode → pack missing
├─► createAgent(environment, "missing-pack", …) → rejected with the missing-pack message
├─▷ [container] nono profile show nolabs-ai/opencode --json → still fails
├─▷ [container] inspect-servers → no server carries the refused attempt's marker
├─▷ [container] nono pull nolabs-ai/opencode@<packVersion> --force → pack installed
└─► createAgent(environment, "manually-pulled-pack", …) → agent with server under nono
```

1. `scenarioMissingNonoPack`: archives the passed-in agent and waits for no nono servers
   (existing setup), then reads the installed pack version and removes the pack, asserting
   `profile show` now fails — all as today.
2. Refused opening: attempts to create an agent with marker `missing-pack` and asserts the
   creation rejects and the rejection message contains this full text:
   `The official OpenCode pack "nolabs-ai/opencode" is not installed. Run "nono pull nolabs-ai/opencode" on the Paseo daemon's host as the user that runs the daemon, then open the agent again. The pull can run pack hooks and change your OpenCode configuration.`
   Assert that it is contained, not equal, because Paseo prefixes the plugin's error.
   (A refused creation returns no handle, so nothing is added to the environment's tracked
   agents and nothing needs archiving.)
3. Still missing, nothing started: asserts `profile show` still fails; waits for no nono
   servers, then asserts no inspected server carries the `missing-pack` marker.
4. Manual pull: runs `nono pull nolabs-ai/opencode@<packVersion> --force` in the container
   and asserts success. No plugin reload or reinstall anywhere in the scenario.
5. Recovery: creates an agent with marker `manually-pulled-pack` and asserts its OpenCode
   server exists with a nono ancestor whose command matches `--profile
   nolabs-ai/opencode` (the existing post-pull assertions, renamed from the automatic-pull
   wording); archives it and waits for no nono servers.
6. Restore: `restoreOpenCodePack` in `finally` re-pulls the recorded version even when an
   earlier step fails (existing helper, kept).

**Test scenarios:**

`test/integration/profile-application.test.ts` — one subtest, replacing "a missing nono pack is
pulled before the OpenCode launch":

- a missing official OpenCode pack refuses the opening until the user pulls it

The subtest runs `scenarioMissingNonoPack`, which proves both outcomes:

- with the official OpenCode pack removed, opening an agent is refused with the manual pull
  command, the pack is still missing, and no OpenCode server starts for the refused agent
- after the official OpenCode pack is pulled in the container without reloading the plugin,
  opening an agent starts its OpenCode server under nono

**Constraints:**
- Reuse existing support helpers; add no new support files and change no other scenario.
- The pack is restored in `finally` even when a step fails, at the version recorded before
  removal.
- Assert the full message text appears in the rejection — not merely that creation throws — and
  assert no server for the refused marker, not merely that no nono server is running.
- Follow `docs/TESTING.md`: an unavailable Docker, daemon, or artifact is reported as
  unavailable or failed with the exact command and exit code, never as a skip.

**Verify:** `pnpm build && pnpm test:integration` — all scenarios pass, including the
rewritten missing-pack scenario

**Commit:** `test: prove a missing official OpenCode pack refuses the opening (#75)`
