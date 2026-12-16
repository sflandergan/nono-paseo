# Task 3 — Address scripted-turn results by command name

**Objective:** Replace index-keyed scripted-turn results (`calls.get(3)`) with results keyed by a
named command, in the shared helper and every integration scenario, so each assertion says which
command it checks.

**Findings:** F3 (PR threads 4954260651, 4954270181, 4954309309). Operator decision: shared
helper, all scenarios.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none.

## Context

`test/integration/support/sandboxed-turn.ts` `runScriptedTurn(environment, agent, token,
commands: readonly string[])` sends the commands to the fixture model, which replays each as a
`shell` tool call with call ID `call_<token>_<index>`, and returns `Map<number, ToolCallResult>`.
The fixture-model protocol (index-based call IDs, a JSON array of commands) stays unchanged;
only the test-side API changes.

## Files

- Modify: `test/integration/support/sandboxed-turn.ts`
- Modify every caller (find them with `grep -rn "runScriptedTurn\|calls.get\|created.get\|Map<number, ToolCallResult>" test/integration`):
  `scenarios/allowed-worktree.ts`, `scenarios/denied-paths.ts`, `scenarios/disable-enable.ts`,
  `scenarios/docker-access.ts`, `scenarios/linked-worktree-git.ts`,
  `scenarios/paseo-plugin-loads.ts`, `scenarios/paseo-plugin-read-only.ts`, `scenarios/reopen.ts`.

## Steps

- [ ] **Change the helper.** In `sandboxed-turn.ts`, replace `runScriptedTurn` with:

  ```ts
  /** A scripted turn's commands, keyed by a name that says what each command proves. */
  export type ScriptedCommands<Name extends string> = Readonly<Record<Name, string>>;

  /** The shell tool call of each named command in one scripted turn. */
  export type ScriptedTurnCalls<Name extends string> = Readonly<Record<Name, ToolCallResult>>;

  /**
   * Runs one scripted turn and returns each named command's shell tool call.
   *
   * The plan travels only through the fixture model prompt; the model server replays each command,
   * in the insertion order of `commands`, as a `shell` tool call and ends with
   * `PROFILE_APPLICATION_DONE:<token>`. Names must not be integer-like, so insertion order holds.
   */
  export async function runScriptedTurn<const Name extends string>(
    environment: Environment,
    agent: PaseoAgentHandle,
    token: string,
    commands: ScriptedCommands<Name>,
  ): Promise<ScriptedTurnCalls<Name>> {
    const names = Object.keys(commands) as Name[];
    const plan = JSON.stringify({ token, commands: names.map((name) => commands[name]) });
    // … unchanged prompt, run, status, lastMessage, and timeline handling building `byIndex` …
    // keep the existing size and per-index presence assertions, naming the missing command:
    //   assert.ok(byIndex.has(index), `missing tool call "${names[index]}": ${commands[names[index]]}`);
    return Object.fromEntries(
      names.map((name, index) => [name, byIndex.get(index) as ToolCallResult]),
    ) as ScriptedTurnCalls<Name>;
  }
  ```

  Rename the internal map to `byIndex`. Leave `ToolCallResult`, `assertSuccess`,
  `assertDeniedRead`, and `assertDeniedWriteDenial` signatures unchanged (they accept
  `ToolCallResult | undefined`).

- [ ] **Migrate each scenario** to an object of named commands and named lookups. Keep command
  text and assertion logic identical; only the keys change. Use these names:

  | File | Commands (in order) → name |
  |---|---|
  | `allowed-worktree.ts` | read inside file → `readInsideFile` |
  | `reopen.ts` | `cat DENIED_HOME` → `readDeniedHome` |
  | `disable-enable.ts` | `cat DENIED_HOME` → `readDeniedHome` |
  | `paseo-plugin-loads.ts` | `true` → `runTrivialCommand` |
  | `paseo-plugin-read-only.ts` | `copyAsset`, `overwriteAsset`, `createBesideAsset`, `readSentinel` |
  | `denied-paths.ts` | `readDeniedHome`, `readDeniedSibling`, `readHomeLink`, `writeAndReadTmp`, `createInHome`, `createInSibling`, `overwriteDeniedHome`, `overwriteDeniedSibling`, `overwriteHomeLink` |
  | `docker-access.ts` run | `runContainer`, `printDockerEnvironment` |
  | `docker-access.ts` network/volume | `createNetwork`, `createVolume`, `runWithNetworkAndVolume` |
  | `docker-access.ts` refused | `bindMountHost`, `runPrivileged`, `execIntoHarnessContainer` |
  | `docker-access.ts` reopen | `startContainer` (the `created` turn), `execIntoOwnContainer` |
  | `linked-worktree-git.ts` | `readHead`, `readLastCommitSubject`, `writeProbeFile`, `addProbeFile`, `commitProbeFile`, `appendCommonConfig`, `createHook`, `createInfoAttributes`, `appendPackedRefs`, `setFsmonitorConfig`, `readSibling`, `recordStatus` |

  Replace parameter types `Map<number, ToolCallResult>` / `ReadonlyMap<number, ToolCallResult>`
  with `ScriptedTurnCalls<…>` of the relevant name union (declare a local
  `type …CommandName = keyof ReturnType<typeof …Commands>` or a string-literal union per file).
  Replace `for (const index of [0, 1, 2]) assertSuccess(calls.get(index))` with explicit named
  calls. Replace diagnostics that map `[...calls.entries()]` to `{ index, … }` with
  `Object.entries(calls).map(([name, call]) => ({ name, … }))`, and diagnostics such as
  `calls.get(1)?.exitCode ?? null` with `calls.overwriteAsset.exitCode`.

  In `linked-worktree-git.ts`, `boundedGitCommands(probe)` returns the named object; remove the
  comment "assertions address each result by its index here". Do not change that file's
  assertions beyond the key replacement (Task 4 changes them).

- [ ] **Confirm no index access remains:**
  `grep -rnE "calls\.get\(|created\.get\(|Map<number, ToolCallResult>" test/integration` → no
  matches.

- [ ] **Run:** `pnpm run typecheck && pnpm run format:check && pnpm build && pnpm test:integration`
  → all exit 0, 12/12 integration tests passing. A transient image or network pull failure is
  re-run, never treated as a skip (`docs/TESTING.md`).

- [ ] **Commit:** `test: address scripted-turn results by command name (#3)` — only the helper
  and scenario files. No `Co-Authored-By` line.
