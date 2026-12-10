# OpenCode bootstrap — Review round 02

## Review context

- PR: <https://github.com/sflandergan/nono-paseo/pull/10>.
- Branch: `feature/opencode-nono-bootstrap`; reviewed HEAD `72b3e23`; base `main` (`b3c43b9`).
- Review date: 2026-12-09. `ui-design: not-required`; no UI handoff or evidence preflight applies.
- This review read the open PR threads, the complete diff, all current source/tests/docs, and the
  repository guides. It ran no verification commands and started no application server; it consumes
  the recorded passing run (52/52 unit tests, 10/10 integration subtests, ordinary
  `/home/paseo/.paseo` layout) as implementation evidence. Production code is unchanged since that
  run. Native macOS execution remains unverified.
- The existing numbered review directory was validated before this round was created: it contains a
  two-digit directory with `plan.md` and `tasks/`. This round is the next free number and did not
  exist before writing.

**Authority statement decided with the maintainer:** the specification, implementation plan and
earlier review guidance are fallible working papers, not a verdict. The maintainer's direct PR
feedback is the current authority. Instructions in those working papers that conflict with that
feedback are superseded and must not be used to justify keeping criticized content. Earlier numbered
review artifacts are immutable under this workflow; they are not edited by this round.

## Approved decisions

These decisions were made one by one with the maintainer before this plan was written.

| # | Decision | Outcome |
|---|---|---|
| D1 | Integration suite | Full modular refactor: split the 1,722-line monolith into focused modules, document fixtures and embedded scripts, deduplicate helpers, and fix verified correctness gaps. |
| D2 | Context terminology | Rename to the external contract terms: `Paseo home`/`PASEO_HOME`, an effect-named generated OpenCode runtime directory, and a read-only launch grant. No new glossary entries; these are technical mechanisms, not domain concepts. |
| D3 | Documentation | Audience-split targeted rewrite in place: agent-facing files contain only non-obvious rules and structural guidance; human-facing files serve users; volatile run facts stay in evidence artifacts. |
| D4 | Unit tests | Rename and harden in place: effect-named test names, remove unasserted claims, delete vacuous/redundant assertions, extract one shared environment helper, drop the digest-only test. |
| D5 | Spec and plan | Supersede in this round. Earlier numbered review artifacts stay untouched. Strike the bogus status-section guidance from `spec.md` and the implementation `plan.md`; this round records supersession explicitly. |
| D6 | GitHub replies | Draft exact replies for threads resolved by these fixes inside this round; post nothing. A separate exact batch must be explicitly approved before any post. |

## Docs used

- PR threads on [#10](https://github.com/sflandergan/nono-paseo/pull/10), including the 40 comments
  posted after the last documentation commit.
- `docs/agents/review-code.md`, `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, `docs/LOGGING.md`.
- `CONTEXT-MAP.md`, `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md`,
  `docs/adr/index.md`, `docs/features/index.md`, `docs/ARCHITECTURE.md`, `README.md`, `AGENTS.md`.
- Current source and unit/integration tests under `src/` and `test/`.
- Paseo public SDK declarations for `wrap` and hook ordering; installed tool versions are recorded in
  the implementation evidence, not restated here.

## Findings

### F-N1 — P1: volatile status/acceptance/version/report text is duplicated across instruction files

Locations: `README.md:6-27` (`Status`, `Acceptance`), `:52` (pnpm pin), `:112-113` (credential
non-goal prose), `:145-154` (eight issue links); `docs/ARCHITECTURE.md:3-23` and `:129-136`;
`docs/TESTING.md:1,12,15-16,29-30,41-54,60-70`; `AGENTS.md:5-13`; `docs/features/index.md:3-9`.

Per-run records, test counts, kernel details, pinned versions and failure narratives are embedded in
files that agents load as instructions or stable references. Every new release or run ages them.
Required outcome: keep stable descriptions and rules; move volatile facts to the linked evidence
artifact with one link; remove duplicated issue lists and "does not do" catalogues.

### F-N2 — P1: `docs/ARCHITECTURE.md` is the wrong document type

Locations: `docs/ARCHITECTURE.md:3-23` (status), `:25-32` (glossary), `:57-84` (operational runbook),
`:86-105` (feature/behaviour description), `:129-136` (verification report).

Architecture is structural guidance for agents: context, component ownership, public boundaries and
trust boundaries. It is not a README, glossary, runbook or status report. Required outcome: a concise
descriptive architecture document shaped for that audience.

### F-N3 — P2: `docs/TESTING.md` is a feature report rather than a testing authority

Locations: `docs/TESTING.md:15-16` (test count), `:29-30` (version pins), `:41-54` (per-test
enumeration), `:60-70` (acceptance report).

Required outcome: retain only the four-command gate, integration gate shape, artifact freshness rule,
unavailable-Docker/kernel policy, where tests live, and a link to evidence. Do not describe
individual tests or volatile run facts.

### F-N4 — P2/M: integration suite is an undocumented monolith with correctness gaps

Locations: `test/integration/profile-application.test.ts` (1,722 lines, ~85 top-level functions,
duplicated disable/re-enable turns at `:1354-1372` and `:1374-1386`, embedded `String.raw` scripts
at `:164-236` and `:238-252`); `test/integration/fixtures/model-server.mjs:1,31-55,93-112,280-287`;
`test/integration/fixtures/setup.mjs:1`; `test/integration/Dockerfile:3-7,45,71`.

Verified gaps: fixtures and embedded scripts have no purpose documentation; no lint script, linter
dependency, CI, or `checkJs` covers `.mjs` fixtures or embedded strings; the bridge tool assertion
is not scoped to the current turn (`model-server.mjs:280-287`, test `:789-794`, `:1185-1197`);
`tool-results.jsonl` is dead output (`model-server.mjs:12,68-98`); policy checks use substring
matching that a parent grant would evade (test `:434-449`); the disable/enable turn does not wait for
archived servers to exit (`:1318`, `:1363-1369` versus the wait at `:1246-1250`); the exit code is
taken only from `metadata.exit` while `detail.exitCode` is collected and never asserted
(`:1467-1481`, `:1497,1508,1521`); the testing guide overstates install-time status verification
(`docs/TESTING.md:41-42` versus test `:488,493-503`); the image ends `USER root` (`Dockerfile:71`) and
the suite masks it with `.withUser("paseo")`.

Required outcome: per D1, split into focused modules, document fixtures and embedded programs,
deduplicate helpers, and close each verified gap with observable assertions and real integration
evidence.

### F-N5 — P2: unit tests carry unclear names, unasserted claims and dead assertions

Locations: `test/runtime-security/profile-application/apply-profile.test.ts:207,223,239,262,287,490,512,216-217,309`;
`directory-path.test.ts:60,106`; `nono.test.ts:101-113,111-124,131`; source `nono.ts:31`.

The "invalid daemon home" setup at `:223` is inert because `apply-profile.ts:23-25` returns before
reading the home; `:490` needs the SDK hook-chain explanation; `:512` tests its own prior output;
`:216-217` and `:309` are implied by preceding assertions; `directory-path.test.ts:106` is a vacuous
`assert.ok`; `nono.test.ts:111-124` writes a digest file no source inspects; "without installing
anything" is asserted nowhere; three environment helpers are duplicated across test files.

Required outcome: per D4 and D2, rename tests to effect-named intent, rename home/bridge terms to the
Paseo terms, remove unasserted claims, delete vacuous coverage, and extract one shared helper.

### F-N6 — P2: terminology was never aligned with the glossary or the maintainer

Locations: `src/runtime-security/profile-application/bridge-directory.ts:4-55`;
`directory-path.ts:16-20`; `nono.ts:17-18`; `apply-profile.test.ts:287`; integration test
`:1031,1057`. `docs/contexts/runtime-security/CONTEXT.md:5-41` defines none of these terms.

Required outcome: per D2, rename `daemonHome`/`DAEMON_HOME_VARIABLE`/`readDaemonHome`/
`resolveDaemonHome` and the `"daemon home"` role to Paseo home terms aligned with `PASEO_HOME`;
rename `bridgeDirectory`/`resolveOpenCodeBridgeDirectory`/`resolveBridgeDirectory` and
`"bridge read grant"` to effect-named generated-runtime-directory and read-only grant terms. Do not
add glossary entries and do not rename a workspace to a sandbox.

### F-N7 — P3: working-paper instructions conflict with the maintainer's document rules

Locations: `spec.md` "Remove implementation instructions and retain an accurate implementation
status"; implementation `plan.md` Task 04 "actual acceptance status". Earlier numbered review
guidance contains the same instruction but is immutable here.

Required outcome: per D5, strike the conflicting sentences from `spec.md` and `plan.md` and record in
this round that those instructions are superseded. Do not treat the working papers as authority for
keeping status sections.

### F-N8 — P3: no recorded final changed-code audit for the post-review diff

The last recorded audit lists pre-refactor names. Current exported declarations introduced or
changed afterwards: `apply-profile.ts:19` `applyProfile`; `directory-path.ts:13` `DirectoryPath`,
`:16` `DirectoryRole`, `:23` `DirectoryContainment`, `:36` `resolveDirectoryPath`, `:81`
`isWithinDirectory`; `nono.ts:14` `BuildNonoLaunchCommandInput`, `:22`
`BuildNonoLaunchCommandOptions`, `:36` `buildNonoLaunchCommand`; `scope.ts:4` `WorkspaceScopeInput`,
`:19` `resolveWorkspaceScope`; `bridge-directory.ts:17` `resolveOpenCodeBridgeDirectory`.

No current function-like body exceeds 40 physical lines, so no exception is needed. Required outcome:
record the enumeration in this round with the new names after D1/D2/D4 rename work is accepted.

### F-N9 — P3: a legacy evidence header contradicts its own later passing section

A historical evidence artifact still opens with an old HEAD and says the task changes were
uncommitted because of the bridge failure, while its own appended section records a passing run.
Earlier numbered review artifacts are immutable, so this is recorded, not edited. Required outcome:
this round treats the dated passing run as current and the earlier header as historical.

## Feedback ledger

IDs preserve PR-thread order; later feedback is added without renumbering. Sub-notes remain linked to
their source ID. `O-*` IDs are review-origin observations. Earlier resolved or answered items are
retained so no source item is silently dropped.

### Earlier source items

| ID | Exact text |
|---|---|
| R01 | “Makes no sense. We already have a settled architecture based on the spec” |
| R02 | “I don’t get why this is here” |
| R03 | “What should this mean? This is not architecture relevant” |
| R04 | “Vague” |
| R05 | “The architecture is not a instruction but a description” |
| R06 | “This should be a description and not instructions” |
| R07 | “Stop being vague here. Paseo has two options to interact with a Paseo project: start an agent session in the local project dir or a worktree. Depending on the agent context that directory should be used” |
| R08 | “I assume symlinks are handled by nono” |
| R09 | “This sounds like we have this under control. We can just document compatibility. Nothing more” |
| R10 | “We probably don’t have the absolute path for nono and I believe we don’t need that. We require it is properly installed” |
| R11 | “Where does that come from? Do you have any evidence?” |
| R12 | “Does nono have interactive file permissions? If yes, we can file an GitHub issue to connect it with Paseo if possible” |
| R13 | “How does that work with our approach? We want to have control over opencode” |
| R14 | “This should be rewritten. It does not fit what we know anymore” |
| R15 | “Latest version is 12.26. check the other versions too” |
| R16 | “Why is it necessary to write some boilerplate code like this yourself? Isn’t there a better way?” |
| R17 | “I don’t understand what’s the goal here. Don’t we get all this information via paseo’s hooks?” |
| R18 | “I don’t get the unrelated part in the test” |
| R19 | “Why do we need paths to find the executable? I thought you simply run ‘which’ and we are done” |
| R20 | “I don’t get the assertion. This is all fake code. What does this do we want to achieve here?” |
| R21 | “Weak, horrible naming” |
| R22 | “What are we testing here? This seems to have zero value to me” |
| R23 | “This should be executed within the docker container, right? We are not bloating our executing system” |
| R23-N2 | “Updated Task 03 in 5b58692. Setup explicitly executes via container.exec; runtime fixtures, worktrees, workspace state, and daemon home stay inside Docker.” |
| R24 | “I don’t get the scenarios. Things that I’d test: run cat on a file inside work dir and write result to a result file - expected success; run cat on a file outside work dir and write result to a result file - expected failure” |
| R24-N2 | “Updated Task 03 in 5b58692 with the exact cat INPUT > RESULT cases: an inside-worktree copy must succeed with matching bytes; denied outside inputs must fail with a permission error and an empty result inside the allowed worktree.” |
| R25 | “Keep it simple\n\n```suggestion\nasync function resolveWorkspaceDirectory(\n```” |
| R26 | “When can this happen?” |
| R27 | “Doesn't something like this fit better?\n\n```suggestion\nexport async function buildNonoLaunchCommand(\n```” |
| R28 | “Isn't this something we can cover in our plugin?” |
| R29 | “The description states this is about the workspace.\nThis doesn't fit the function name.” |
| R30 | “Directories should not be thrown around as strings” |
| R31 | “Weak types for the params” |
| R32 | “I don't get what label should mean in this context” |

### New source items from this review

| ID | Thread / anchor | Exact text |
|---|---|---|
| R33 | 4862982936 `docs/features/index.md:1` | “This is not a pure feature index. It goes into details and has plain agent instructions” |
| R34 | 4863002237 `docs/ARCHITECTURE.md:6` | “It's strange that there is no reference to nono here. From this abstract I don't get a clear view what the pkugin does” |
| R35 | 4863006357 `docs/ARCHITECTURE.md:3` | “Implementation status? / That doesn't fit an architecture document” |
| R36 | 4863019718 `docs/ARCHITECTURE.md:21` | “We will sort out the macos execution when we try the plugin out on this machine” |
| R37 | 4863028141 `docs/ARCHITECTURE.md:27` | “Why is this here? / This is the architecture doc and not the domain glossary” |
| R38 | 4863037108 `docs/ARCHITECTURE.md:129` | “This doesn't belong here” |
| R39 | 4863049346 `docs/ARCHITECTURE.md:57` | “This is mixing architecture with a detailed README. / Keep in mind that this is an agent instruction guiding how the architecture is shaped and code is structured.” |
| R40 | 4863053226 `docs/ARCHITECTURE.md:88` | “This is feature description, right?” |
| R41 | 4863076116 `docs/TESTING.md:12` | “Why not plain pnpm build?” |
| R42 | 4863084493 `docs/TESTING.md:16` | “This will age quickly. / Drop this unnecessary comment about specific tests and the test count” |
| R43 | 4863092473 `docs/TESTING.md:1` | “Focus on non obvious facts and don't write a bloated document” |
| R44 | 4863093676 `docs/ARCHITECTURE.md:1` | “Focus on non obvious facts and don't write a bloated document” |
| R45 | 4863099419 `docs/TESTING.md:29` | “We don't need the version numbers in here” |
| R46 | 4863106095 `docs/TESTING.md:31` | “You don't need to describe each and every integration test here ... / These are project instruction guiding how we test and where we find them. / Individual test descriptions belong to the test” |
| R47 | 4863122858 `docs/TESTING.md:60` | “This is a report of this feature. / That's a temporary output and does not belong here.” |
| R48 | 4863163868 `model-server.mjs:31` | “Unclear what this does. / Neither the name is good nor does it have documentation” |
| R49 | 4863176317 `model-server.mjs:93` | “Unclear what this does. / Not a good name nor does it have documentation” |
| R50 | 4863194885 `model-server.mjs:1` | “Add jsdoc about the purpose of this file” |
| R51 | 4863195992 `setup.mjs:1` | “Add jsdoc about the purpose of this file” |
| R52 | 4863222095 `Dockerfile:45` | “What is meant with legacy builder?” |
| R53 | 4863244047 `profile-application.test.ts:164` | “Purpose of this inline script is unclear. / Also, I don't like that we don't have any linting on it” |
| R54 | 4863245295 `profile-application.test.ts:238` | “Purpose of this inline script is unclear. / Also, I don't like that we don't have any linting on it” |
| R55 | 4863266973 `profile-application.test.ts:1` | “Horrible code quality. / This is hard to and not well shaped. / It's a big pile of mud” |
| R56 | 4863320886 `apply-profile.test.ts:207` | “I don't get my head around what this description should mean. / How about: test("agents other than OpenCode are executed unmodified", async () => {” |
| R57 | 4863324743 `apply-profile.test.ts:223` | “I don't get the test intent” |
| R58 | 4863335938 `apply-profile.test.ts:239` | “Daemon home is confusing. / Why don't you simply call this paseo home?” |
| R59 | 4863343039 `apply-profile.test.ts:262` | “test("an invalid daemon home prevents an OpenCode launch", async () => {” |
| R60 | 4863348079 `apply-profile.test.ts:287` | “What is bridge read grant? We never aligned on that terminology” |
| R61 | 4863363529 `apply-profile.test.ts:512` | “Test intent is unclear to me” |
| R62 | 4863367976 `apply-profile.test.ts:490` | “As asked in the source code before, how can this happen?” |
| R63 | 4863378075 `bridge-directory.ts:8` | “what is bridge directory? We never agreed on that terminology” |
| R64 | 4863413812 `directory-path.test.ts:60` | “Directory role is only used for the error messages. Putting this into the test description just makes the test confusing” |
| R65 | 4863421287 `nono.test.ts:101` | “This duplicates code from another test” |
| R66 | 4863429135 `nono.test.ts:131` | “"without installing anything" - that's pure slop” |
| R67 | 4863449688 `AGENTS.md:1` | “This should not describe every feature of this repo. / We have a feature index for that. / These instructions should contain the most important information for agents. / It is loaded by every agent” |
| R68 | 4863456658 `README.md:6` | “We don't need a status in here.” |
| R69 | 4863461554 `README.md:18` | “This is not an implementation status report. / It is the project README ...” |
| R70 | 4863468630 `README.md:145` | “Delete it. / We don't need to duplicate github issues ...” |
| R71 | 4863480236 `README.md:52` | “We should not duplicate versions in here. / This will age quickly” |
| R72 | 4863493621 `README.md:112` | “Don't write what the plugin does not do” |

### User instructions and review-origin observations

| ID | Exact text |
|---|---|
| U01 | “Use the review-code skill.” |
| U02 | “Reconsider the spec” |
| U03 | “I don’t get the options. Please elaborate” |
| U04 | “Are there no standard types for this? If not, we can introduce a directory / path type” |
| U05 | “Write the fix plan” |
| U06 | “F-N7 the spec and plan are completely nonsense. That agent didn’t understand how to document properly” |
| U07 | “I think we need to make some decisions before you can write a plan, e.g. how to resolve that sloppy test implementation and some context makings, as well as how to clean up the docs. Can we go through them one by one?” |
| U08 | “Im struggling between one and two. We need to make sure our docs fit to the right audience (agent versus human). Don’t bloat agent context and document the non obvious” |
| O01 | “Existing-file write denial is untested.” |
| O02 | “The integration layout masks a bridge-access risk.” |
| O03 | “The refreshed-workspace task instruction names the wrong descriptor property.” |
| O-N1 | “Volatile status/acceptance/version/report text is duplicated across instruction files.” |
| O-N2 | “The bridge tool assertion is not scoped to the current turn.” |
| O-N3 | “Policy checks use substring matching instead of path containment.” |
| O-N4 | “The disable/enable turn can race archived servers.” |
| O-N5 | “A digest-package test cannot fail for its named concern.” |
| O-N6 | “Vacuous and redundant assertions weaken the unit tests.” |
| O-N7 | “No final changed-code audit exists for the post-review diff.” |
| O-N8 | “A legacy evidence header contradicts its own later passing section.” |

## Fix strategy and task overview

Execution order: **01 → 02 → 03 → 04 → 05**. Workers edit only the files their task lists. Tasks 01 and
02 must be accepted before 03 narrates the final names and structure.

| # | Task | Findings / requirements | Objective | Primary files | Task-local verification | File |
|---|---|---|---|---|---|---|
| 01 | Rename Paseo terms and harden unit tests | F-N5, F-N6; R56–R66, R58, R60, R63; O-N5, O-N6 | Effect-named tests and home/bridge terminology without glossary additions | `src/runtime-security/profile-application/*.ts`, `test/runtime-security/profile-application/*.test.ts` | Focused unit tests, typecheck, unit suite | [tasks/01-rename-terms-and-harden-unit-tests.md](tasks/01-rename-terms-and-harden-unit-tests.md) |
| 02 | Refactor the integration suite into modules | F-N4; R48–R55; O-N2–O-N4 | Split the monolith, document fixtures, close verified correctness gaps | `test/integration/**` | Typecheck, unit suite, build, integration gate | [tasks/02-refactor-integration-suite.md](tasks/02-refactor-integration-suite.md) |
| 03 | Rewrite docs by audience | F-N1, F-N2, F-N3; R01–R06, R14, R33–R47, R67–R72; O-N1 | Stable agent-facing rules and human-facing README; volatile facts linked only | `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/features/index.md` | Complete-file comparison against source and evidence; no application checks | [tasks/03-rewrite-docs-by-audience.md](tasks/03-rewrite-docs-by-audience.md) |
| 04 | Supersede stale working-paper guidance and record the audit | F-N7, F-N8, F-N9; U06, O-N7, O-N8 | Strike conflicting status instructions; record final audit and supersession | `spec.md`, `plan.md`, this round's `plan.md` | Full read against decisions and final code; no application checks | [tasks/04-supersede-guidance-and-audit.md](tasks/04-supersede-guidance-and-audit.md) |
| 05 | Draft PR replies for resolved threads | D6; all resolved requirement IDs | Exact reply batch, explicitly not posted | This round's `pr-replies.md` | Match thread IDs and bodies to resolved findings; no GitHub writes | [tasks/05-draft-pr-replies.md](tasks/05-draft-pr-replies.md) |

## Verification baseline and evidence ownership

- Code tasks require `pnpm run typecheck`, `pnpm test`, `pnpm run build`, then `pnpm test:integration`,
  in that order. Task 01 runs only the unit-level checks; Task 02 owns the full sequence.
- Integration acceptance runs against the disposable Docker daemon only: install/reload/`ls` must show
  the exact `nono-paseo` plugin `running`, and a real sandboxed OpenCode turn must exercise the
  allowed and denied paths, bridge reads, lifecycle, missing pack, disable/re-enable and cleanup.
- Docker/kernel unavailability is an unavailable or failed gate, never a skipped assertion.
- Documentation-only tasks run no application checks and consume the recorded runtime evidence.
- Review-code consumes this evidence and the final diff; it does not run verification commands.
- The dated passing run remains the implementation evidence. A legacy evidence header that still
  describes the earlier blocked state is historical and is not edited, per the workflow's immutability
  rule for earlier numbered review artifacts.

## Requirement-to-finding-to-task mapping

| Requirement IDs | Finding | Disposition |
|---|---|---|
| R01–R06, R14 | F-N1, F-N2 | Task 03; descriptive, audience-split docs |
| R07, R08 | — | Code/spec addressed; scope selection and symlink enforcement remain real integration gates |
| R09–R13 | — | Answered or tracked as follow-up; no version enforcement, replacement transport, or installer in v1 |
| R15–R22 | — | Historical naming/coverage requests addressed by current modules and owning-layer tests |
| R23, R23-N2, R24, R24-N2 | — | Implemented and accepted with the recorded ordinary-layout run |
| R25, R27, R29–R32 | — | Renamed/typed in earlier accepted work; retained as source items |
| R26, R62 | F-N5 | Answered by the public SDK hook-chain contract; Task 01 makes the test intent explicit |
| R28 | — | Intentionally unresolved; installation responsibility requires a separate design decision; no installer is added |
| R33, R35, R36, R42–R45, R47, R67–R72 | F-N1 | Task 03 |
| R34, R37–R40, R44 | F-N2 | Task 03 |
| R41, R46 | F-N3 | Task 03 |
| R48–R55 | F-N4 | Task 02 |
| R56, R57, R59, R61, R64–R66 | F-N5 | Task 01 |
| R58, R60, R63 | F-N6 | Task 01 |
| U01–U05 | — | Review workflow, design reconciliation, directory-type direction and plan approval already supplied |
| U06, U08 | F-N7, F-N1–F-N3 | Working papers superseded; audience split applied to docs |
| U07 | — | Decisions D1–D6 recorded above |
| O01–O03, O-N8 | — | Earlier evidence and review-origin items retained; O-N8 recorded, earlier artifacts immutable |
| O-N1 | F-N1 | Task 03 |
| O-N2–O-N4 | F-N4 | Task 02 |
| O-N5, O-N6 | F-N5 | Task 01 |
| O-N7 | F-N8 | Task 04 |

## GitHub replies and completion boundary

No reply is posted by this round. [Task 05](tasks/05-draft-pr-replies.md) writes exact drafts for
threads resolved by Tasks 01–04. The maintainer must approve an exact target/type/body batch before
the helper is used, and approval to implement or write this plan does not authorize posting or
resolving threads.

At handoff, review-owned artifacts under this round are committed on the scoped branch and published
with the git-publish skill after final verification, per the implement workflow. No empty commit is
created when no owned file changed.

## Supersession and final changed-code audit

**Authority.** The specification, this implementation plan, and earlier review guidance are fallible
working papers, not a verdict. The maintainer's direct PR feedback is the current authority.
Instructions in those working papers that conflict with it are superseded and must not be used to
justify keeping criticized content. Earlier numbered review artifacts are immutable under this
workflow and were not edited.

### Superseded guidance

The following working-paper instructions are superseded. Exact text before and after:

- `spec.md:434` — before: “Remove implementation instructions and retain an accurate implementation
  status.” After: “Remove implementation instructions; keep the description structural and minimal,
  and leave volatile acceptance facts in the evidence artifact.”
- `plan.md:3` — before: “Status: Reviewed and updated on 2026-12-07. Implementation has not
  started.” After: “Working paper, not a status report: keep agent-facing guidance structural and
  minimal and leave volatile acceptance facts in the evidence artifact.”
- `plan.md:57` (Task 04 objective) — before: “Describe implemented behavior and synchronize
  verification guidance”. After: “Describe implemented behavior; keep guidance structural and
  minimal and leave volatile acceptance facts in the evidence artifact”

The quoted Task 04 wording “actual acceptance status” is not present in the current implementation
plan. The instruction originated in the earlier round's immutable task artifact; this section
supersedes it without editing the artifact. No status requirement, installer behavior, or
compatibility claim was added.

### Final changed-code audit

The audit baseline is the accepted work on this branch: Task 01 (`0623f08`, corrected by `c428ec9`),
Task 02 (`d621972`), and Task 03 (`244c1b3`). This is every exported declaration in `src/` at that
baseline, with its exact path, line, and one-line contract. New or changed declarations after review
round 01:

- `src/runtime-security/profile-application/apply-profile.ts:19` — `applyProfile`: applies the nono
  launch prefix to built-in OpenCode openings, leaving other providers and unrelated request fields
  unchanged.
- `src/runtime-security/profile-application/bridge-directory.ts:17` —
  `resolveGeneratedOpenCodeRuntimeDirectory`: resolves and validates the generated
  `<PASEO_HOME>/runtime/opencode` directory as the only added read-only launch grant.
- `src/runtime-security/profile-application/directory-path.ts:16` — `DirectoryRole`: diagnostic
  names for the directories resolved through `resolveDirectoryPath`.
- `src/runtime-security/profile-application/nono.ts:14` — `BuildNonoLaunchCommandInput`: validated
  workspace scope and generated runtime directory that bound a nono launch.
- `src/runtime-security/profile-application/nono.ts:36` — `buildNonoLaunchCommand`: discovers nono,
  checks the installed `nolabs-ai/opencode` profile, and returns the literal launch argument array.

Retained unchanged:

- `src/index.server.ts:13` — default contribution: registers one `agent.open.before` hook and
  returns its cleanup.
- `src/runtime-security/profile-application/directory-path.ts:13` — `DirectoryPath`: branded string
  recording a directory that was absolute and canonical when constructed.
- `src/runtime-security/profile-application/directory-path.ts:23` — `DirectoryContainment`:
  scope/candidate pair tested for containment.
- `src/runtime-security/profile-application/directory-path.ts:36` — `resolveDirectoryPath`:
  canonicalizes an existing absolute directory or throws role-specific corrective context.
- `src/runtime-security/profile-application/directory-path.ts:81` — `isWithinDirectory`: reports
  whether the candidate is the scope itself or a directory beneath it.
- `src/runtime-security/profile-application/nono.ts:22` — `BuildNonoLaunchCommandOptions`: optional
  abort signal for the prerequisite check.
- `src/runtime-security/profile-application/scope.ts:4` — `WorkspaceScopeInput`: the attached
  workspace directory, or `null`, plus the requested directory.
- `src/runtime-security/profile-application/scope.ts:19` — `resolveWorkspaceScope`: selects the
  workspace or standalone scope and refuses a requested directory outside the workspace.

No changed TypeScript function-like body exceeds 40 physical lines. The brace-span scan of all
`src/` and `test/` TypeScript measured a maximum body length of 40 physical lines and found no body
over 40; no exception is retained.

### Evidence history

The earlier round's evidence artifact still opens with a legacy header that describes the
pre-amendment blocked ordinary-layout run and uncommitted task changes. That header is historical.
The dated passing section later appended to that artifact, and this round's fresh passing evidence for
the refactored integration suite, are current. The header is not edited because earlier numbered
review artifacts are immutable under this workflow.

This appended section contains no link to an earlier numbered review artifact and makes no claim
that a working paper is authoritative.
