# OpenCode bootstrap — Review round 03

## Review context

- PR: <https://github.com/sflandergan/nono-paseo/pull/10>; branch `feature/opencode-nono-bootstrap`;
  reviewed HEAD `11c14ee`; base `main`.
- Review date: 2026-12-11. `ui-design: not-required`; no UI handoff or evidence preflight applies.
- The review read all 61 unresolved inline threads (the PR has no conversation comments), the full
  current source, the unit and integration tests touched by the new threads, and the repository
  guides. It ran no verification commands and started no application server. It consumes the last
  recorded passing gate (2026-12-10: 51 unit tests, 10/10 integration subtests, Docker on macOS);
  every commit after that run is documentation-only, so the evidence is not stale for code.
- Explore investigations verified each technical claim of the 20 threads posted on 2026-12-10 and
  2026-12-11 against the code. The 41 earlier threads were closed by already-committed work and are
  carried in the ledger without re-verification in this round.
- This round is self-contained: every finding below is recorded in full and needs no other round.

**Authority statement.** The maintainer's direct PR feedback is the current authority. The spec,
plans and earlier guidance are fallible working papers. The spec's requirement to "pin versions in
integration tests" (spec `:94`, `:348`) stays satisfied by the Dockerfile pins; no spec revision is
needed. If a fix contradicts a working paper, revise the paper rather than keeping the criticized
content.

## Approved decisions

| # | Decision | Outcome |
|---|---|---|
| D1 | Version assertions | Delete `verifyToolVersions` and every stale "pinned ..." comment. The Dockerfile is the single version pin. The missing-pack scenario restores the pack version recorded before removal; no version literal remains in test code. |
| D2 | Name for the Paseo-written OpenCode plugin | "Paseo OpenCode plugin". No glossary change. `bridge` and `generated` are removed from every identifier, file name and description. |
| D3 | Source directory name | `openCodeRuntimeDirectory` (the maintainer's proposal): the directory `<PASEO_HOME>/runtime/opencode`. |
| D4 | Fix structure | One structured fix plan (eight findings). No architecture or spec change. |

## Docs used

- PR threads on #10; `docs/agents/review-code.md`; `docs/CODING_GUIDELINES.md`; `docs/TESTING.md`;
  `docs/LOGGING.md`; `CONTEXT-MAP.md`; `docs/contexts/README.md`;
  `docs/contexts/runtime-security/CONTEXT.md`; `docs/adr/index.md`; `docs/features/index.md`;
  `docs/ARCHITECTURE.md`; `README.md`; `AGENTS.md`.
- Current source under `src/` and tests under `test/`.
- Paseo public SDK declarations for `PluginLaunchWrap` and hook ordering
  (`@getpaseo/plugin` `dist/server/lifecycle.d.ts:67-68,138,204-211`).

## Findings

### F1 — P2: "generated" and "bridge" vocabulary is undefined and misleading

Locations: `src/runtime-security/profile-application/bridge-directory.ts` (file name, `:5`, `:8`,
`:17`, `:53-76`); `apply-profile.ts:2,14,16,30,32`; `directory-path.ts:20`; `nono.ts:17-18,33,47,62`;
`test/runtime-security/profile-application/bridge-directory.test.ts` (file name and `:28`, `:58-274`);
`apply-profile.test.ts:25,37-39,59,260,318`; `nono.test.ts:28,49,80-84,184,341-345`;
`test/integration/profile-application.test.ts:10-11,41-44`; `scenarios/bridge.ts` and
`scenarios/bridge-integrity.ts` (file names and exports); `support/generated-runtime.ts` (file name
and nine exports); `support/constants.ts:18-19,33,38-46`; `support/types.ts:77-93`;
`support/policy.ts:6,13,34,97-121`; `support/environment.ts:18,38-39`; `support/timeline.ts:109`.

`bridge-directory.ts` contains no bridge symbol; it resolves `<PASEO_HOME>/runtime/opencode`. The
plugin's only action on that directory is a read-only launch grant. "Generated" describes nothing the
plugin does, and `apply-profile.ts:16` says "ungenerated Paseo home path". Neither word appears in
the glossary. Required outcome: effect-named identifiers per D2 and D3 everywhere, with the
glossary untouched.

### F2 — P2: `test/integration/support/` is organized by kind, not domain

Locations: `support/types.ts` (17 exported types, 17 importing files); `support/constants.ts` (16
importers, five unrelated concerns); `support/policy.ts`, `processes.ts`, `timeline.ts`,
`diagnostics.ts` (names too generic for their content).

Each type has one clear owner: `CommandResult` → commands, `ContainerHandle` → container,
`Environment` and `SetupResult` → environment, `Denied*` → the denied-paths scenario, process types →
process inspection, runtime-directory/plugin-probe types → the Paseo OpenCode plugin module,
`ToolCallResult`/`TurnToolNames` → the turn module, `LaunchGrants` → the nono policy module.
`constants.ts` mixes repository paths, Paseo daemon and home values, fixture paths, plugin package
and tool names, and timeouts. `policy.ts` is nono policy, `processes.ts` is OpenCode server and nono
process inspection, `timeline.ts` runs a scripted turn and asserts tool outcomes, `diagnostics.ts`
collects container failure logs. Required outcome: no catch-all module for types or constants; each
declaration lives in the module that owns its concern; file and export names state that concern.

### F3 — P2: exact tool-version assertions cost a manual update

Locations: `test/integration/support/environment.ts:53-66` (`verifyToolVersions`, called at `:34`);
`scenarios/missing-pack.ts:76` (hardcoded `nolabs-ai/opencode@0.4.2`); comments at
`support/timeline.ts:52-53` and `support/constants.ts:39`.

OpenCode `2.3.2`, nono `0.83.0`, Paseo `0.18.2` and pack `0.4.2` are asserted here and pinned in the
Dockerfile (`:8,:10,:20,:61`), which also runs `--version` at build time. Each upgrade must update
both. Required outcome per D1.

### F4 — P3: `AGENTS.md` links the feature index

Locations: `AGENTS.md:7-8`; `docs/agents/brainstorm.md`, `planner.md`, `bugfix.md`,
`review-code.md` (`Load` lists omit it); `idea.md:9` and `finish.md:9-10` already load it.

The feature index serves brainstorming, planning, bugfixing and reviewing, not implementing.
Required outcome: remove the link from `AGENTS.md`; add the index to the `Load` list of the four role
documents that lack it.

### F5 — P3: three unit-test names are weak, and the `wrap` branch is unexplained

Locations: `test/runtime-security/profile-application/apply-profile.test.ts:214`, `:267`,
`:442-444`; `src/runtime-security/profile-application/apply-profile.ts:36-44`.

The Paseo SDK documents that a later hook "may omit the wrap or return the same one; a different wrap
fails the operation" (`lifecycle.d.ts:67-68`), so another plugin's earlier hook can set `wrap`.
Nothing at `apply-profile.ts:36` says so, and the test comment also claims "or the caller" can set
it, which the SDK does not establish. Required outcome: explain the branch at its source, correct the
test comment, and use names that state trigger and outcome.

### F6 — P3: `missing-pack.ts` names

Locations: `test/integration/scenarios/missing-pack.ts:24` (exported `scenarioMissingPack`); `:96`
(`expectAgentCreationFailure`, file-local, not exported).

The maintainer asked for `scenarioMissingNonoPack` at `:24`. The `:96` thread calls the function
exported; it is not, but its name is generic for what it does (it expects the agent creation to fail
because the pack is missing). Required outcome: rename both; keep the file name consistent.

### F7 — P3: `newToken` has no stated purpose

Location: `test/integration/support/commands.ts:150` (`newToken(label)`, 8 call sites across 6
files: `allowed-worktree`, `bridge`, `denied-paths`, `disable-enable`, `reopen` scenarios and
`generated-runtime.ts`).

It returns `${label}-${randomBytes(6).toString("hex")}` to make unique names, is undocumented, and
sits in the command-execution module although it concerns naming. Required outcome: a name stating
the purpose, a one-line contract, and a home that fits.

### F8 — P3: README still states what the plugin does not do

Locations: `README.md:20-21` (tail of the prerequisite refusal sentence), `:78-79` ("No
whole-Paseo-home ... grant is made"), `:96-97` ("never creates directories or falls back"); plus
the "generated OpenCode runtime directory" wording from F1 at `README.md:59,63,72,76,86` and
`docs/ARCHITECTURE.md:14`. The security-boundary statements at `:81-84` (shared `/tmp`, reachable
credentials) are disclosures and stay.

Required outcome: trim the three non-security passages; apply the F1 terminology to README and
architecture text; keep every statement a user needs to understand the real security boundary.

## Feedback ledger

IDs follow PR-thread order; `N*` are the new threads from 2026-12-10/11, `T*` are earlier threads.
Items are never renumbered. Quotes are exact.

### New source items

| ID | thread_id | Anchor | Exact text |
|---|---|---|---|
| N01 | 4879058625 | `docs/ARCHITECTURE.md:28` | “This is still very detailed. This is not a codemap…” |
| N02 | 4879257624 | `docs/TESTING.md:53` | “I don’t get the goal here. Lots of nots nothing what to do/ what’s important” |
| N03 | 4884361945 | `apply-profile.ts:30` | “I don't get the generated naming. What is generating here?” |
| N04 | 4884364371 | `bridge-directory.ts:1` | “I'm not happy with this file name. What is a bridge directory?” |
| N05 | 4884368593 | `bridge-directory.ts:17` | “I don't like the generated terminology. I'd reduce to openCodeRuntimeDirectory or find a better name when it is clear what is in the folder” |
| N06 | 4884450325 | `support/commands.ts:150` | “Purpose of this function?” |
| N07 | 4884476900 | `scenarios/missing-pack.ts:24` | “suggestion: `export async function scenarioMissingNonoPack(`” |
| N08 | 4884481263 | `scenarios/missing-pack.ts:96` | “For an exported function the name is quite generic” |
| N09 | 4884528343 | `support/constants.ts:1` | “Constants belong to a domain and not a generic help file” |
| N10 | 4884536214 | `support/diagnostics.ts:1` | “Too generic naming” |
| N11 | 4884546744 | `support/environment.ts:53` | “I don't get why we do specific version testing here? This must be updated whenever we upgrade dependencies and collides heavily with dependabot / renovate” |
| N12 | 4884675195 | `AGENTS.md:8` | “Do not link this here. This should be covered in our docs/agents. The feature docs are mainly relevant for brainstorming, planning, bugfixing and reviewing. Not for implementing” |
| N13 | 4884686295 | `support/generated-runtime.ts:1` | “Weak naming. Runtime is not specific enough” |
| N14 | 4884694424 | `support/policy.ts:1` | “I'd name this nono-policy” |
| N15 | 4884699963 | `support/processes.ts:1` | “Again. Too generic naming” |
| N16 | 4884704497 | `support/timeline.ts:1` | “Too generic naming. Also, timeline does not really fit to what we are doing in this project” |
| N17 | 4884712152 | `support/types.ts:1` | “I don't want one single place where all types are defined. That's not good domain driven design where we should put files and types to the domain package where they belong” |
| N18 | 4885583405 | `apply-profile.test.ts:214` | “suggestion: `test("an invalid Paseo home prevents an OpenCode launch", async () => {`” |
| N19 | 4885596900 | `apply-profile.test.ts:267` | “Weak test description.” |
| N20 | 4891778928 | `apply-profile.test.ts:444` | “I don’t get how this can happen” |

### Earlier source items

Each earlier thread was closed by already-committed work before this round and is carried here
without re-verification, except where mapped to a finding. Closed items need no new task; their
replies stay unposted until approved.

| ID | thread_id | Anchor | Exact text | Disposition |
|---|---|---|---|---|
| T01 | 4848910053 | `apply-profile.ts:40` | “Keep it simple” (suggests `resolveWorkspaceDirectory`) | carried, closed |
| T02 | 4848914568 | `apply-profile.ts:37` | “When can this happen?” | F5 (same `wrap` question as N20) |
| T03 | 4848944264 | `nono.ts:27` | “Doesn't something like this fit better?” (suggests `buildNonoLaunchCommand`) | carried, closed |
| T04 | 4848976088 | `nono.ts:101` | “Isn't this something we can cover in our plugin?” | carried, closed |
| T05 | 4849020219 | `scope.ts:14` | “The description states this is about the workspace. This doesn't fit the function name.” | carried, closed |
| T06 | 4849024061 | `scope.ts:15` | “Directories should not be thrown around as strings” | carried, closed |
| T07 | 4849026103 | `scope.ts:33` | “Weak types for the params” | carried, closed |
| T08 | 4849031099 | `scope.ts:41` | “I don't get what label should mean in this context” | carried, closed |
| T09 | 4863002237 | `ARCHITECTURE.md:6` | “It's strange that there is no reference to nono here. From this abstract I don't get a clear view what the pkugin does” | carried, closed |
| T10 | 4863006357 | `ARCHITECTURE.md:3` | “Implementation status? That doesn't fit an architecture document” | carried, closed |
| T11 | 4863019718 | `ARCHITECTURE.md:21` | “We will sort out the macos execution when we try the plugin out on this machine” | carried, closed |
| T12 | 4863028141 | `ARCHITECTURE.md:27` | “Why is this here? This is the architecture doc and not the domain glossary” | carried, closed |
| T13 | 4863037108 | `ARCHITECTURE.md:129` | “This doesn't belong here” | carried, closed |
| T14 | 4863049346 | `ARCHITECTURE.md:57` | “This is mixing architecture with a detailed README. Keep in mind that this is an agent instruction guiding how the architecture is shaped and code is structured.” | carried, closed |
| T15 | 4863053226 | `ARCHITECTURE.md:88` | “This is feature description, right?” | carried, closed |
| T16 | 4863076116 | `TESTING.md:12` | “Why not plain pnpm build?” | carried, closed |
| T17 | 4863084493 | `TESTING.md:16` | “This will age quickly. Drop this unnecessary comment about specific tests and the test count” | carried, closed |
| T18 | 4863099419 | `TESTING.md:29` | “We don't need the version numbers in here” | carried, closed |
| T19 | 4863106095 | `TESTING.md:31` | “You don't need to describe each and every integration test here ... These are project instruction guiding how we test and where we find them. Individual test descriptions belong to the test” | carried, closed |
| T20 | 4863122858 | `TESTING.md:60` | “This is a report of this feature. That's a temporary output and does not belong here.” | carried, closed |
| T21 | 4863163868 | `fixtures/model-server.mjs:31` | “Unclear what this does. Neither the name is good nor does it have documentation” | carried, closed |
| T22 | 4863176317 | `fixtures/model-server.mjs:93` | “Unclear what this does. Not a good name nor does it have documentation” | carried, closed |
| T23 | 4863222095 | `integration/Dockerfile:45` | “What is meant with legacy builder?” | carried, closed |
| T24 | 4863244047 | `profile-application.test.ts:164` | “Purpose of this inline script is unclear. Also, I don't like that we don't have any linting on it” | carried, closed |
| T25 | 4863245295 | `profile-application.test.ts:238` | “Purpose of this inline script is unclear. Also, I don't like that we don't have any linting on it” | carried, closed |
| T26 | 4863320886 | `apply-profile.test.ts:207` | “I don't get my head around what this description should mean. How about: test("agents other than OpenCode are executed unmodified", ...)” | carried, closed |
| T27 | 4863324743 | `apply-profile.test.ts:223` | “I don't get the test intent” | carried, closed |
| T28 | 4863335938 | `apply-profile.test.ts:239` | “Daemon home is confusing. Why don't you simply call this paseo home?” | carried, closed |
| T29 | 4863343039 | `apply-profile.test.ts:262` | “suggestion: test("an invalid daemon home prevents an OpenCode launch", ...)” | carried, closed (same name N18 refines) |
| T30 | 4863348079 | `apply-profile.test.ts:287` | “What is bridge read grant? We never aligned on that terminology” | F1 (term removal verified by the final audit) |
| T31 | 4863363529 | `apply-profile.test.ts:512` | “Test intent is unclear to me” | carried, closed |
| T32 | 4863367976 | `apply-profile.test.ts:490` | “As asked in the source code before, how can this happen?” | F5 (same `wrap` question as N20) |
| T33 | 4863378075 | `bridge-directory.ts:8` | “what is bridge directory? We never agreed on that terminology” | F1 |
| T34 | 4863413812 | `directory-path.test.ts:60` | “Directory role is only used for the error messages. Putting this into the test description just makes the test confusing” | carried, closed |
| T35 | 4863421287 | `nono.test.ts:101` | “This duplicates code from another test” | carried, closed |
| T36 | 4863429135 | `nono.test.ts:131` | “"without installing anything" - that's pure slop” | carried, closed |
| T37 | 4863456658 | `README.md:6` | “We don't need a status in here.” | carried, closed |
| T38 | 4863461554 | `README.md:18` | “This is not an implementation status report. It is the project README ...” | carried, closed |
| T39 | 4863468630 | `README.md:145` | “Delete it. We don't need to duplicate github issues ...” | carried, closed |
| T40 | 4863480236 | `README.md:52` | “We should not duplicate versions in here. This will age quickly” | carried, closed |
| T41 | 4863493621 | `README.md:112` | “Don't write what the plugin does not do” | F8 (residual passages) |

## Fix strategy

Rename the production vocabulary first (F1 source), then the unit-test names that share those files
(F5), then restructure the integration suite (F2, F1 integration, F7), then its scenario names and
version handling (F6, F3), then documentation (F4, F8), then record the audit and draft replies. Each
code task runs `pnpm run typecheck` and `pnpm test`; tasks touching `test/integration/**` also run
`pnpm build` and `pnpm test:integration`. No task weakens an assertion: renames and moves must
preserve every existing observable check. The controller reruns the full four-command gate after
the last code task.

## Tasks

| # | Task | Objective | Files | File |
|---|---|---|---|---|
| 01 | Rename the OpenCode runtime directory | Replace `bridge`/`generated` in source and unit tests with `openCodeRuntimeDirectory` terms | `src/runtime-security/profile-application/*`, `test/runtime-security/profile-application/*` | [tasks/01-rename-opencode-runtime-directory.md](tasks/01-rename-opencode-runtime-directory.md) |
| 02 | Clarify unit-test names and the `wrap` branch | Rename three tests; explain the `wrap` branch at its source | `apply-profile.ts`, `apply-profile.test.ts` | [tasks/02-clarify-unit-tests-and-wrap-branch.md](tasks/02-clarify-unit-tests-and-wrap-branch.md) |
| 03 | Reorganize integration support by domain | Delete `types.ts`/`constants.ts`; rename generic modules; name the Paseo OpenCode plugin; document `newToken` | `test/integration/**` | [tasks/03-reorganize-integration-support.md](tasks/03-reorganize-integration-support.md) |
| 04 | Name the scenarios and drop version assertions | Rename missing-pack exports; remove version asserts and literals | `test/integration/**` | [tasks/04-name-scenarios-and-drop-version-asserts.md](tasks/04-name-scenarios-and-drop-version-asserts.md) |
| 05 | Move the feature index to role documents | Remove the link from `AGENTS.md`; load it in four roles | `AGENTS.md`, `docs/agents/*.md` | [tasks/05-move-feature-index-to-roles.md](tasks/05-move-feature-index-to-roles.md) |
| 06 | Trim README and align terminology | Remove non-security "does not" prose; apply F1 terms in README and architecture | `README.md`, `docs/ARCHITECTURE.md` | [tasks/06-trim-readme-and-align-terms.md](tasks/06-trim-readme-and-align-terms.md) |
| 07 | Record the audit and draft replies | Record changed-code audit and verification; draft exact unposted PR replies | this round's `evidence.md`, `pr-replies.md` | [tasks/07-record-audit-and-draft-replies.md](tasks/07-record-audit-and-draft-replies.md) |

Dependencies: 02 after 01; 04 after 03; 06 after 01 and 03; 07 last.

## Requirement-to-finding mapping

| Requirement | Finding | Task | Disposition |
|---|---|---|---|
| N03, N04, N05, N13, T30, T33 | F1 | 01, 03, 06 | Fix |
| N09, N10, N14, N15, N16, N17 | F2 | 03 | Fix |
| N06 | F7 | 03 | Fix |
| N07, N08 | F6 | 04 | Fix; N08's premise ("exported") is inaccurate for the anchored line, the generic name is still fixed |
| N11 | F3 | 04 | Fix |
| N12 | F4 | 05 | Fix |
| N18, N19, N20, T02, T32 | F5 | 02 | Fix; T02/T32/N20 also get a reply explaining the SDK hook-chain contract |
| T41 | F8 | 06 | Fix (trim non-security prose; disclosures retained) |
| N01, N02 | none | none | Already resolved: `docs/ARCHITECTURE.md` and `docs/TESTING.md` are 35-line structural documents; reply only |
| T01, T03–T29, T31, T34–T40 | none | none | Closed by committed work before this round; carried, not re-verified here; replies stay unposted pending approval |

## Completion boundary

After Task 07 and the controller's four-command gate, publish with the `git-publish` skill. Nothing
is posted to GitHub without an exact approved reply batch.
