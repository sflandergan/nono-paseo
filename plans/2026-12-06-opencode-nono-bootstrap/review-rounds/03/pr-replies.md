# Review round 03 PR replies — NOT APPROVED FOR POSTING

> **Not approved for posting.** This file is a draft only. Do not post these bodies to GitHub and
> do not resolve any thread until the maintainer approves this exact batch.

Source: live fetch with
`bash .claude/skills/github-pr-comments/scripts/fetch-pr-comments.sh` on 2026-12-11 (61 unresolved
inline threads). Every `thread_id` below was cross-checked against that output, and every cited line
against the final files. All targets are `inline thread`.

## N01 — `docs/ARCHITECTURE.md:28`

- thread_id: `4879058625`
- target: inline thread
- anchor: `docs/ARCHITECTURE.md:28` (outdated)
- body:

~~~markdown
`docs/ARCHITECTURE.md` is now a 35-line document. It covers ownership, the hook boundary, the
process and trust boundary, and source-versus-artifact; the file-by-file codemap is gone. The
round-03 commit `44c7113` aligned the remaining terminology at `:14`.
~~~

## N02 — `docs/TESTING.md:53`

- thread_id: `4879257624`
- target: inline thread
- anchor: `docs/TESTING.md:53` (outdated)
- body:

~~~markdown
`docs/TESTING.md` is now a 35-line document. It states the four-command gate, what a passing gate
requires, where the tests live, and four testing rules; the long list of things the suite does not
do is gone.
~~~

## N03 — `src/runtime-security/profile-application/apply-profile.ts:30`

- thread_id: `4884361945`
- target: inline thread
- anchor: `src/runtime-security/profile-application/apply-profile.ts:30`
- body:

~~~markdown
Renamed the terminology and the runtime-directory variable. `apply-profile.ts` no longer calls the
directory "generated": it resolves `resolveOpenCodeRuntimeDirectory()` and the error text names "the
OpenCode runtime directory". See `src/runtime-security/profile-application/apply-profile.ts:14-16,30`
and `src/runtime-security/profile-application/opencode-runtime-directory.ts:7-16`; commit `432c4f0`.
~~~

## N04 — `src/runtime-security/profile-application/bridge-directory.ts:1`

- thread_id: `4884364371`
- target: inline thread
- anchor: `src/runtime-security/profile-application/bridge-directory.ts:1`
- body:

~~~markdown
The file is now `src/runtime-security/profile-application/opencode-runtime-directory.ts`. It
contains no `bridge` symbol and resolves `<PASEO_HOME>/runtime/opencode` at `:16`. Commit `432c4f0`.
~~~

## N05 — `src/runtime-security/profile-application/bridge-directory.ts:17`

- thread_id: `4884368593`
- target: inline thread
- anchor: `src/runtime-security/profile-application/bridge-directory.ts:17`
- body:

~~~markdown
Reduced to the proposal: `openCodeRuntimeDirectory` as the variable, and
`resolveOpenCodeRuntimeDirectory` as the resolver in
`src/runtime-security/profile-application/opencode-runtime-directory.ts:16`. The fixed path segments
are `runtime/opencode` at `:5`, and the error text says "OpenCode runtime directory". Commit
`432c4f0`; the integration constant was renamed at
`test/integration/support/paseo-opencode-plugin.ts:17` in `368d782`.
~~~

## N06 — `test/integration/support/commands.ts:150`

- thread_id: `4884450325`
- target: inline thread
- anchor: `test/integration/support/commands.ts:150`
- body:

~~~markdown
`newToken` was renamed to `uniqueName(prefix)` and moved to its naming home,
`test/integration/support/fixture-worktree.ts:11-14`. Its one-line contract: it returns `prefix` plus
a random suffix so concurrent fixtures never collide. Commit `368d782`.
~~~

## N07 — `test/integration/scenarios/missing-pack.ts:24`

- thread_id: `4884476900`
- target: inline thread
- anchor: `test/integration/scenarios/missing-pack.ts:24`
- body:

~~~markdown
Done: `scenarioMissingPack` became `scenarioMissingNonoPack` at
`test/integration/scenarios/missing-nono-pack.ts:25`; the file is now `missing-nono-pack.ts` and the
suite step reads "a missing nono pack prevents an OpenCode launch"
(`test/integration/profile-application.test.ts:46-47`). Commit `9b5e230`.
~~~

## N08 — `test/integration/scenarios/missing-pack.ts:96`

- thread_id: `4884481263`
- target: inline thread
- anchor: `test/integration/scenarios/missing-pack.ts:96`
- body:

~~~markdown
The helper at that line is not exported; it is file-local. Its name was generic for what it does, so
it was renamed to `createAgentExpectingMissingPackFailure` at
`test/integration/scenarios/missing-nono-pack.ts:123`. Commit `9b5e230`.
~~~

## N09 — `test/integration/support/constants.ts:1`

- thread_id: `4884528343`
- target: inline thread
- anchor: `test/integration/support/constants.ts:1`
- body:

~~~markdown
`support/constants.ts` is deleted. Each constant now sits with its concern: repository, fixture and
`dist` paths in `test/integration/support/container.ts:15-18`; daemon port, home variables, home and
daemon config in `test/integration/support/paseo-daemon.ts:1-14`; fixture paths, provider and unique
names in `test/integration/support/fixture-worktree.ts:3-14`; plugin package and tool names in
`test/integration/support/paseo-opencode-plugin.ts:17-29`; `TURN_TIMEOUT_MS` in
`sandboxed-turn.ts:7`; `PROCESS_TIMEOUT_MS` in `opencode-server-processes.ts:5`. Commit `368d782`.
~~~

## N10 — `test/integration/support/diagnostics.ts:1`

- thread_id: `4884536214`
- target: inline thread
- anchor: `test/integration/support/diagnostics.ts:1`
- body:

~~~markdown
`support/diagnostics.ts` is now `test/integration/support/container-failure-diagnostics.ts`, and
`collectDiagnostics` became `collectContainerFailureDiagnostics` at `:6`. Commit `368d782`.
~~~

## N11 — `test/integration/support/environment.ts:53`

- thread_id: `4884546744`
- target: inline thread
- anchor: `test/integration/support/environment.ts:53`
- body:

~~~markdown
Removed `verifyToolVersions` and its call from `createEnvironment` at
`test/integration/support/environment.ts:54-74`. The Dockerfile is the single version pin
(`test/integration/Dockerfile:8,10,20,61`) and runs `nono --version` and `opencode --version` at
build time. The real turn and `logEffectivePackPolicy` still fail when a tool is missing. Commit
`9b5e230`.
~~~

## N12 — `AGENTS.md:8`

- thread_id: `4884675195`
- target: inline thread
- anchor: `AGENTS.md:8`
- body:

~~~markdown
Removed the feature-index link from `AGENTS.md`. The index is now loaded by the roles that use it:
`docs/agents/brainstorm.md:10`, `docs/agents/bugfix.md:11`, `docs/agents/planner.md:11`, and
`docs/agents/review-code.md:14` (`idea.md` and `finish.md` already loaded it). Commit `ce2bb64`.
~~~

## N13 — `test/integration/support/generated-runtime.ts:1`

- thread_id: `4884686295`
- target: inline thread
- anchor: `test/integration/support/generated-runtime.ts:1`
- body:

~~~markdown
`support/generated-runtime.ts` is now `test/integration/support/paseo-opencode-plugin.ts`, and its
exports use the Paseo OpenCode plugin terms: `inspectOpenCodeRuntimeDirectory` at `:64`,
`selectPaseoPluginPackage` at `:94`, `findPaseoPluginUrl` at `:113`, `assertPaseoPluginEntry` at
`:144`, `assertPaseoPluginLoaded` at `:164`, `createPaseoPluginAssetProbe` at `:192`, and
`provePaseoPluginAccessOutsideSandbox` at `:220`. Commit `368d782`.
~~~

## N14 — `test/integration/support/policy.ts:1`

- thread_id: `4884694424`
- target: inline thread
- anchor: `test/integration/support/policy.ts:1`
- body:

~~~markdown
Renamed to `test/integration/support/nono-policy.ts`. It owns the nono pack check and the launch-grant
assertions: `logEffectivePackPolicy` at `:23` and `assertLaunchGrants` at `:102`. Commit `368d782`.
~~~

## N15 — `test/integration/support/processes.ts:1`

- thread_id: `4884699963`
- target: inline thread
- anchor: `test/integration/support/processes.ts:1`
- body:

~~~markdown
Renamed to `test/integration/support/opencode-server-processes.ts`. It owns only OpenCode server
process inspection and nono ancestry: `inspectServers` at `:31` and `findNonoParent` at `:78`.
Commit `368d782`.
~~~

## N16 — `test/integration/support/timeline.ts:1`

- thread_id: `4884704497`
- target: inline thread
- anchor: `test/integration/support/timeline.ts:1`
- body:

~~~markdown
Renamed to `test/integration/support/sandboxed-turn.ts`. It runs one scripted turn and asserts its
tool outcomes: `runScriptedTurn` at `:36` and `readTurnToolNames` at `:128`. The timeline-specific
wording is gone. Commit `368d782`.
~~~

## N17 — `test/integration/support/types.ts:1`

- thread_id: `4884712152`
- target: inline thread
- anchor: `test/integration/support/types.ts:1`
- body:

~~~markdown
`support/types.ts` is deleted. Types now live with their domain: `CommandResult` in
`test/integration/support/commands.ts:6`; `ContainerHandle` in `container.ts:20`; `SetupResult` and
`Environment` in `environment.ts:22,43`; process types in `opencode-server-processes.ts:7,14`;
plugin and runtime-directory types in `paseo-opencode-plugin.ts:31-61`; turn types in
`sandboxed-turn.ts:9,21`; `LaunchGrants` in `nono-policy.ts:13`; denied-path types are module-local
in `scenarios/denied-paths.ts:27-42`. Commit `368d782`.
~~~

## N18 — `test/runtime-security/profile-application/apply-profile.test.ts:214`

- thread_id: `4885583405`
- target: inline thread
- anchor: `test/runtime-security/profile-application/apply-profile.test.ts:214`
- body:

~~~markdown
Renamed to exactly the suggestion at
`test/runtime-security/profile-application/apply-profile.test.ts:214`:
`test("an invalid Paseo home prevents an OpenCode launch", ...)`. Commit `5759358`.
~~~

## N19 — `test/runtime-security/profile-application/apply-profile.test.ts:267`

- thread_id: `4885596900`
- target: inline thread
- anchor: `test/runtime-security/profile-application/apply-profile.test.ts:267`
- body:

~~~markdown
Renamed at `test/runtime-security/profile-application/apply-profile.test.ts:267` to
`test("an OpenCode launch gets the profile for every opening reason and purpose", ...)`. Commit
`5759358`.
~~~

## N20 — `test/runtime-security/profile-application/apply-profile.test.ts:444`

- thread_id: `4891778928`
- target: inline thread
- anchor: `test/runtime-security/profile-application/apply-profile.test.ts:444`
- body:

~~~markdown
This can happen because the Paseo SDK lets an earlier `agent.open.before` hook set `wrap`:
`PluginSessionOpenRequest.wrap` is optional (`@getpaseo/plugin/dist/server/lifecycle.d.ts:138`), and
`agent.open.before` receives that request type (`:204`). The `PluginLaunchWrap` contract says a later
hook may omit the wrap or return the same one, and a different wrap fails the operation (`:64-70`).
The branch now explains that at `src/runtime-security/profile-application/apply-profile.ts:36-37`,
and the test comment cites the SDK at
`test/runtime-security/profile-application/apply-profile.test.ts:442-444`. Commit `5759358`.
~~~

## T02 — `src/runtime-security/profile-application/apply-profile.ts:37`

- thread_id: `4848914568`
- target: inline thread
- anchor: `src/runtime-security/profile-application/apply-profile.ts:37`
- body:

~~~markdown
An earlier `agent.open.before` hook can set `wrap` because the SDK's
`PluginSessionOpenRequest.wrap` is optional (`@getpaseo/plugin/dist/server/lifecycle.d.ts:138`) and
every `agent.open.before` hook receives that request (`:204`). The `PluginLaunchWrap` contract
permits a later hook to omit the wrap or return the same one; a different wrap fails the operation
(`:64-70`). The branch now states this at
`src/runtime-security/profile-application/apply-profile.ts:36-37`. Commit `5759358`.
~~~

## T30 — `test/runtime-security/profile-application/apply-profile.test.ts:287`

- thread_id: `4863348079`
- target: inline thread
- anchor: `test/runtime-security/profile-application/apply-profile.test.ts:287` (outdated)
- body:

~~~markdown
Removed the "bridge read grant" term. The test now says `--read` and compares against
`fixture.openCodeRuntimeDirectory` at
`test/runtime-security/profile-application/apply-profile.test.ts:239-261`; the source doc names "the
OpenCode runtime directory" at `src/runtime-security/profile-application/apply-profile.ts:14-15`.
Commit `432c4f0`.
~~~

## T32 — `test/runtime-security/profile-application/apply-profile.test.ts:490`

- thread_id: `4863367976`
- target: inline thread
- anchor: `test/runtime-security/profile-application/apply-profile.test.ts:490` (outdated)
- body:

~~~markdown
Same answer as the source thread: the SDK lets an earlier `agent.open.before` hook set `wrap`
(`@getpaseo/plugin/dist/server/lifecycle.d.ts:138,204`), and a later hook may omit it or return the
same wrap; a different wrap fails the opening (`:64-70`). The branch now explains this at
`src/runtime-security/profile-application/apply-profile.ts:36-37`, and the tests cover a different
wrap (`test/runtime-security/profile-application/apply-profile.test.ts:445`) and an identical wrap
(`:467`). Commit `5759358`.
~~~

## T33 — `src/runtime-security/profile-application/bridge-directory.ts:8`

- thread_id: `4863378075`
- target: inline thread
- anchor: `src/runtime-security/profile-application/bridge-directory.ts:8` (outdated)
- body:

~~~markdown
The file is now `src/runtime-security/profile-application/opencode-runtime-directory.ts`, and its
term is "OpenCode runtime directory" at `:7-16`. No `bridge` term remains. Commit `432c4f0`.
~~~

## T41 — `README.md:112`

- thread_id: `4863493621`
- target: inline thread
- anchor: `README.md:112` (outdated)
- body:

~~~markdown
Removed the three non-security "does not" passages: the launch-refusal tail (`README.md:20-21`), the
whole-Paseo-home grant sentence (now the positive grant description at `:74-77`), and the "never
creates directories or falls back" sentence (now `:91-94`). The security-boundary disclosures remain
at `README.md:79-82` (shared `/tmp`, reachable credentials). Commit `44c7113`.
~~~
