# OpenCode bootstrap — Review round 01

## Review context

**Goal:** Close the approved review findings without silently broadening sandbox permissions or adding installation behavior.

**Architecture:** Keep Paseo's built-in OpenCode provider and lifecycle, the public launch hook, and nono-owned enforcement. Carry validated directory values through profile application. Add a bounded read grant for Paseo-generated OpenCode bridge assets, then exercise the installed artifact with an ordinary daemon-home layout before accepting compatibility.

**Tech stack:** Existing strict TypeScript/NodeNext, Node test runner, pnpm 12.26.0, Paseo/SDK 0.18.2, OpenCode 2.3.2, nono 0.83.0, pack 0.4.2, esbuild, and Testcontainers. No new dependency is proposed.

- Reviewed PR: <https://github.com/sflandergan/nono-paseo/pull/10>.
- Reviewed HEAD: `890ae572` (abbreviated); comparison: `origin/main...HEAD`.
- The maintainer approved writing this plan, not implementation or GitHub replies.
- This review performed source/document inspection only. It ran no verification commands or application servers.
- The pre-existing, untracked `../../progress.md` was read but not modified or adopted as a review-owned artifact.
- Tasks 01–02 of the implementation are recorded accepted; Task 03 runtime acceptance and Task 04 documentation are not recorded accepted. Integration code exists, but that is not evidence that the suite passed.
- `ui-design: not-required`; no UI handoff or integration-evidence preflight applies.

### Current reconciliation status — 2026-12-09

- The maintainer requested this F02 spec/round amendment and approved the narrow generated-bridge read grant, additive-policy acceptance boundary, and fail-closed path-resolution rules. This is design/documentation approval, not authorization to implement or post GitHub replies.
- Review Tasks 01–02 are accepted at `7fe8eb7` and `e5ae696`. Their pre-existing controller checkbox edits remain untouched by this amendment.
- Task 03's real ordinary-layout run is **blocked**, with a confirmed generated-bridge `EACCES`; Task 04 has not started. The uncommitted integration diff is retained.
- Execute the newly scoped Task 05 after separate implementation authorization, then resume Task 03, then Task 04. Existing task numbers are preserved: execution order is **01 → 02 → 05 → 03 → 04**.
- The approved specification is amended in place at the maintainer's request. The original implementation tasks remain historical. This is an explicit revision of existing round 01, not a renumbered replacement round.
- `evidence.md` and `handoff-brainstorm.md` retain the failed-run record and pre-decision handoff. This decision supersedes the handoff's request for a design decision, not its evidence, implementation pause, or R28 separation. Neither file is rewritten or adopted into this amendment's commit.
- No production code, permissions, dependencies, integration test, or `progress.md` changes belong to this amendment.

## Docs used

- [Approved specification](../../spec.md) and [implementation plan](../../plan.md), including all four implementation task files.
- `docs/agents/review-code.md`, `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, and `docs/LOGGING.md`. The logging document currently contains only its heading.
- `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/README.md`, `docs/contexts/runtime-security/CONTEXT.md`, and `docs/adr/index.md`. The ADR index contains no decisions.
- Complete current README, architecture/context documents, feature index, and affected plan/task documents.
- Installed Paseo 0.18.2 SDK/protocol declarations and relevant client implementation.
- [Paseo hooks](https://paseo.sh/docs/plugins/hooks.md), especially launch wraps and dedicated OpenCode servers.
- [nono 0.83.0 CLI definitions](https://github.com/nolabs-ai/nono/blob/v0.83.0/crates/nono-cli/src/cli.rs), [supervisor documentation](https://nono.sh/docs/cli/features/supervisor.md), and existing [issue #11](https://github.com/sflandergan/nono-paseo/issues/11).
- [Node filesystem paths](https://nodejs.org/api/fs.html#file-paths) and installed `node_modules/@types/node/fs.d.ts:10`.
- Review-code, GitHub-PR-comments, planning-structure, feature-documentation, and git-publish workflow instructions.
- For the F02 amendment: this round's `evidence.md` and `handoff-brainstorm.md`, current source and unit-test contracts, pinned Paseo 0.18.2 daemon sources, current public hook documentation, and the brainstorm/grill-with-docs workflow. The pinned source findings below constrain the design; current web docs do not substitute for the pinned runtime.

Source filenames `apply-profile.ts`, `nono.ts`, and `scope.ts` below refer to `src/runtime-security/profile-application/`; their unit-test filenames refer to `test/runtime-security/profile-application/`. Unqualified integration line references refer to `test/integration/profile-application.test.ts`. Spec/implementation-plan references name the original feature documents, not this review index. Historical line references and initial review dispositions are snapshots from the reviewed HEAD; use the amended spec's section headings and dated current-status section for current authority.

## Findings

### F01 — P2: Existing denied fixtures are never targeted by writes

**Location:** `test/integration/profile-application.test.ts:426–460`; `test/integration/fixtures/setup.mjs:68–80`.

The fixture setup seeds two existing files and proves the unconfined user can modify them. The sandboxed commands read those files but direct writes only to new `denied-home-write.txt` and `denied-sibling-write.txt` paths. The original-byte comparisons therefore do not establish overwrite protection. The workspace symlink is also only read.

A policy allowing write-only access to an existing fixture while denying new-file creation would pass these assertions. Specification lines 291–293 require inability to modify the fixtures, including through the symlink.

**Required outcome:** Attempt writes to both existing fixtures and through the workspace symlink; require permission denial and verify the original bytes from the trusted driver. Keep creation denial distinguishable from modification denial.

**Resolution evidence:** Task 01's commands and assertions plus recorded real integration results. This is a review-origin finding, not an expansion of R24's read-copy request.

### F02 — P2: The only integration layout hides a daemon-home bridge dependency

**Location:** `test/integration/profile-application.test.ts:20–24,206–223`; `src/runtime-security/profile-application/nono.ts:36–51`.

At the reviewed HEAD, the suite deliberately placed `PASEO_HOME` under granted `/tmp` so Paseo's generated OpenCode bridge could load. It did not exercise a daemon home outside the workspace and `/tmp`. Production granted no additional daemon-home path. That fixture could not establish compatibility for an ordinary, otherwise-ungranted daemon home.

**At initial review:** The special layout and its stated bridge-access reason were established, but the exact import path, effective grants, and startup failure were not. **Now confirmed by Task 03:** With `/home/paseo/.paseo`, the sandboxed server cannot open `runtime/opencode/paseo-v2-<digest>/package.json`. The effective pack grants do not cover the home. See the dated `evidence.md`; this is a real integration reproduction, not evidence from a user's production daemon.

**Required outcome:** Implement the approved bounded bridge read grant in Task 05, then resume Task 03 with an otherwise-ungranted daemon home, real bridge functionality, bridge read/integrity assertions, unrelated daemon-state denial, and all retained enforcement/lifecycle observations. Moving trusted daemon state into writable `/tmp` is not proof of normal-install compatibility.

**Resolution evidence:** Task 05 implementation plus fresh Task 03 ordinary-layout results and dated command output. Design is reconciled, but F02 remains runtime-unresolved until those gates pass; no blanket daemon-home grant is authorized.

### F02 design decision — approved 2026-12-09

The approved specification's “Generated OpenCode bridge access” section is the product contract.

1. Add exactly `--read BRIDGE`, where `BRIDGE` is the canonical existing `<PASEO_HOME>/runtime/opencode`. Workspace and `/tmp` read/write grants and upstream policy remain unchanged.
2. Read the actual absolute home only from the trusted plugin process's `PASEO_HOME`. Reject absent, empty, relative, or tilde input rather than guessing. Canonicalize the home, allowing a symlinked daemon home; canonicalize its fixed generated subtree and require equality with `<canonical-home>/runtime/opencode`. Refuse a redirected generated location. Do not import private Paseo modules.
3. Use the existing validated directory type and explicit diagnostic roles. Pass bridge and scope as named typed launch inputs. Missing/invalid paths refuse the launch; no creation, ancestor fallback, relocation, global configuration change, or unsandboxed retry.
4. The parent-directory grant handles later-created digest packages and atomic replacement. It exposes all contents of that generated subtree, not only the current package. No whole-home, whole-`runtime`, or `opencode-home` grant is authorized.
5. `--read` is additive, not a deny rule. Ordinary-layout acceptance places the bridge outside every effective read/write grant and proves write denial there. Overlapping workspace/`/tmp`/upstream grants are documented limitations, not a new production rejection or policy-rewriting feature.
6. Preserve current non-goals: no installer/updater, whole-workspace containment, or credential protection. R28 remains separately unresolved under D01. Backend-only: UI classification remains not required.

**Why this approach:** The generated directory is the narrowest stable grant available without discovering private digest paths or changing Paseo. Exact-file grants are brittle across atomic replacement, and the v2 package is not yet materialized at hook time. Upstream relocation would need a new supported contract. A pre-existing managed bridge in OpenCode configuration is not available on a fresh install and installing one would change setup/global configuration. `/tmp` remains a workaround, not normal-install acceptance.

**Pinned source basis:** Read-only investigation of Paseo 0.18.2 from the installed app archive established:

- CLI foreground `daemon run`, managed starts, and desktop starts use `startDaemonInstance`; `server/config-environment.js` sets `env.PASEO_HOME = input.home`. `server/plugins/runtime.js` forks the plugin worker without an environment override. Agent `request.env` is a separate launch-override map, not authority for the daemon home.
- `server/bootstrap.js` initializes the provider runtime before starting plugin runtime. `agent/providers/opencode` bridge initialization materializes the v1 artifact and creates `runtime/opencode` first. The v2 runtime materializes its digest package after the open hook and before spawning nono.
- Bridge materialization writes `package.json`, `server.js`, and `state.mjs`; the v2 bundle imports `./state.mjs`. The supported hook has no bridge relocation field and does not receive the later-injected bridge URL.

These are compatibility facts for the pinned baseline, not a guarantee for every future Paseo release. Unit tests cover the trusted path contract; integration must demonstrate it against the real pinned daemon. No native macOS claim is added.

### F03 — P3: Internal directory values remain unchecked string types

**Location:** `src/runtime-security/profile-application/scope.ts:14–41`; `src/runtime-security/profile-application/nono.ts:27–36`; `apply-profile.ts:23–25`.

Validation currently returns plain strings and containment accepts plain strings. The maintainer requested a directory/path type if no suitable standard type exists. Node's `PathLike` is `string | Buffer | URL`; it does not encode a canonical, existing directory. `fs.Dir` is an open resource, not a path value.

**Required outcome:** Introduce a small project-owned directory type constructed by the existing absolute-path, canonicalization, and directory checks. Carry it through scope selection, containment, and launch construction. Keep SDK input strings and external argument arrays at their boundaries. Use named inputs where same-typed positional arguments obscure their roles.

The type records validation at construction, not permanent filesystem identity or a replacement for nono/OS enforcement. Do not introduce a filesystem framework, dependency, or invented domain hierarchy.

**Resolution evidence:** Task 02's compile-time contract, existing filesystem rejection/containment tests, and unchanged launch behavior.

### F04 — P3: Explicit naming and parameter-role feedback remains open

**Location:** `apply-profile.ts:40`; `nono.ts:27`; `scope.ts:14,41`.

The requested `resolveWorkspaceDirectory` and `buildNonoLaunchCommand` names were not adopted. The scope resolver's workspace responsibility and the diagnostic `label` role remain questioned. These requirements are not rejected merely because the existing names can be defended against the old plan.

**Required outcome:** Apply the two explicit rename requests; name the scope operation `resolveWorkspaceScope`, with its standalone fallback documented; replace the generic diagnostic label with an explicit, constrained directory role. Retain the private `buildNonoArguments` constructor and public SDK `wrap` terminology at the external contract.

**Resolution evidence:** Task 02's final declarations, imports, tests, and full exported-contract review.

### F05 — P3: Documentation handoff is unfinished

**Location:** `docs/ARCHITECTURE.md:5–25`; `README.md:7–21`; `docs/TESTING.md:8–25,48–49`; `docs/features/index.md:3`.

Architecture still contains setup instructions, README still leads with an unimplemented future plugin, and testing guidance says no tests exist. The feature index also conflates absence of implementation with absence of maps. Most of this is explicitly pending implementation Task 04, not a newly discovered runtime regression.

There are also factual planning discrepancies: implementation Task 01 names the wrong refreshed-workspace property, Task 02 omits the required esbuild build-approval file, and historical plan/spec status headers describe the preimplementation state.

**Required outcome:** Finish descriptive architecture, usable setup/compatibility/security documentation, and accurate verification guidance after runtime evidence is available. Record planning corrections here rather than rewriting the existing implementation tasks to carry review fixes.

**Resolution evidence:** Task 04's complete-file comparison and this round's planning errata. Unavailable runtime evidence must remain unavailable, not become a release or compatibility claim.

## D01 — R28 requires spec/design reconsideration

At `nono.ts:87–100`, the plugin refuses a missing/unusable pack and asks the user to run `nono pull`. R28 asks whether the plugin should cover this. The maintainer explicitly selected **“Reconsider the spec”**.

The specification currently excludes automatic installation and upgrades (`spec.md:27,87–93,235–241`). That is a design conflict to resolve, not grounds to reject R28. Use `/brainstorm` to reconsider installation responsibility, installation/wiring trust, consent, version selection, concurrent launches, failure/cancellation, and the hook budget.

**Disposition:** Intentionally unresolved pending an approved spec/design decision. No task below implements an installer, downloads software during a launch, or changes the existing fail-closed prerequisite behavior. This plan does not choose automatic installation or assume it is safe.

## Fix strategy and task overview

Execute only after implementation is separately authorized. Workers edit only their listed files.

| # | Task | Findings / requirements | Objective | Primary files | Task-local verification | File |
|---|---|---|---|---|---|---|
| 01 | Verify writes to existing denied fixtures | F01; O01 | Distinguish overwrite/symlink modification denial from new-file creation denial | `test/integration/profile-application.test.ts` | Unit/typecheck/build/integration sequence; real container observations | [tasks/01-verify-existing-file-write-denials.md](tasks/01-verify-existing-file-write-denials.md) |
| 02 | Carry validated directories and clarify names | F03, F04; R25, R27, R29–R32, U04 | Make directory validation explicit in types and adopt requested names | Profile-application source and matching unit tests | Focused Node tests, typecheck, unit suite, build | [tasks/02-type-directories-and-clarify-names.md](tasks/02-type-directories-and-clarify-names.md) |
| 05 | Grant generated bridge reads | F02; O02 | Implement the approved bounded bridge read grant and trusted path validation; execute before resuming 03 | Bridge resolver, profile-application source and matching unit tests | TDD; typecheck/unit/build/integration; disposable reload/status and real turn | [tasks/05-grant-generated-bridge-reads.md](tasks/05-grant-generated-bridge-reads.md) |
| 03 | Validate the normal daemon-home layout | F02; O02 | Resume after 05; verify bridge reads/integrity, daemon-state denial, and current aggregate acceptance | Existing integration diff; append-only evidence in this round | All four package commands; container reload/status, real turn, lifecycle | [tasks/03-verify-normal-daemon-home.md](tasks/03-verify-normal-daemon-home.md) |
| 04 | Finish implementation documentation | F05; R01–R06, R14, O03 | After fresh 03 acceptance, document bridge scope/limitations and actual behavior without inventing capability maps | README, architecture/testing guides, feature index, AGENTS status | Complete-file source/evidence comparison; no application checks for docs-only edits | [tasks/04-finish-implementation-documentation.md](tasks/04-finish-implementation-documentation.md) |

### Verification baseline and evidence ownership

- Code work requires `pnpm run typecheck` and `pnpm test`. Build the current source with `pnpm run build` before integration.
- `pnpm test:integration` is separate from the unit suite. The controller owns final runtime acceptance and records command dates, exact commands, exit codes, versions, and observations.
- Run `paseo plugin reload nono-paseo` and `paseo plugin ls` only against the disposable container daemon. Require that exact ID to reach `running`, and require a real sandboxed OpenCode turn. No existing-user-daemon smoke test is added.
- Docker/kernel unavailability is unavailable/failing, never a successful skipped enforcement check.
- Do not manufacture test-first evidence by running missing imports/files or adding pointless scaffolding. Coverage-only improvements may pass immediately against correct runtime behavior; record that honestly.
- Review-code consumes this evidence and the diff; it does not execute these commands itself.
- `evidence.md` now records the blocked ordinary-layout attempt and workaround comparison. Task 03 appends fresh acceptance after Task 05; preserve the dated failed run. The file's existence is not passing evidence.

### Planning errata and historical evidence

These are complete current corrections, not requests to re-execute completed scaffolding:

1. `workspaces.ref(id).refresh()` returns a descriptor with `workspaceDirectory`; `.directory` is the handle's getter. Evidence: `apply-profile.ts:48–56`, installed client `dist/index.js:261–263`, and protocol `dist/messages.d.ts:10279`. Implementation Task 01's “and its directory” wording is imprecise; the current implementation uses the correct property.
2. Task 02's effective build-file scope includes `pnpm-workspace.yaml` with `allowBuilds.esbuild: true`, alongside its listed package/build/manifest/ignore files. Do not remove the file merely because the original ownership list omitted it.
3. Source and integration code exist. The original “implementation has not started” status headers describe an earlier planning state; this round is the current review status. Do not use those headers to deny implementation exists or use source existence to claim runtime acceptance.
4. The pre-existing progress hashes `cf72c2a` and `a688243` refer to existing commits. Their task-owned content is identical to current `928f050` and `78b8d55`; differences are toolkit configuration outside those tasks. Do not invalidate acceptance solely because of the rebase, modify the untracked progress file, or treat those hashes as command-result evidence.
5. The R23/R24 follow-ups say Task 03 was updated in `5b58692`; they do not claim that documentation commit implemented the integration suite.

## Feedback ledger

IDs R01–R32 retain PR-thread order. Additional notes retain their parent source ID; subrequirements remain linked to the original exact quote. U IDs are later user instructions. O IDs are review-origin observations. No source was deleted or renumbered.

For open requirements, the mapped task's acceptance section defines proof of resolution. A plan is disposition evidence, not proof that code is fixed.

### R01 — thread 4818122843; architecture line 5
> Makes no sense. We already have a settled architecture based on the spec

Interpretation/target: describe the approved architecture and factual implementation status in `docs/ARCHITECTURE.md`, not merely defer design to a future implementation. Outcome: descriptive current architecture. Open: F05 / Task 04.

### R02 — thread 4818124358; architecture line 11
> I don’t get why this is here

Interpretation/target: the “Start with one provisional … context” instruction needs descriptive relevance or removal. This is not inferred as a request to remove the Runtime Security context. Proof: Task 04's full architecture read. Open: F05.

### R03 — thread 4818128028; architecture line 12
> What should this mean? This is not architecture relevant

Interpretation/target: remove the feature-scaffolding instruction from architecture; planning owns implementation order. Proof: architecture describes components rather than prescribing scaffolding. Open: F05 / Task 04.

### R04 — thread 4818129135; architecture line 13
> Vague

Interpretation/target: replace “Keep … separate” with concrete ownership and launch flow. No additional boundary is inferred. Proof: Task 04's responsibility/process description. Open: F05.

### R05 — thread 4818132614; architecture line 15
> The architecture is not a instruction but a description

Interpretation/target: describe the server-only integration and policy ownership rather than instruct “Produce …”. Proof: complete descriptive architecture. Open: F05 / Task 04.

### R06 — thread 4818134607; architecture line 1
> This should be a description and not instructions

Interpretation/target: file-wide descriptive rewrite, independently retained despite overlapping R02–R05. Proof: full-content architecture review. Open: F05 / Task 04.

### R07 — thread 4818160595; specification outdated line 71
> Stop being vague here. Paseo has two options to interact with a Paseo project: start an agent session in the local project dir or a worktree. Depending on the agent context that directory should be used

R07.1 requires the local workspace directory; R07.2 requires the attached worktree directory rather than the source checkout. Current spec lines 71–77 and `apply-profile.ts:40–56` express the selection; unit cases at `apply-profile.test.ts:218–266` cover both. Code/spec addressed; no runtime-pass claim is inferred.

### R08 — thread 4818162613; specification outdated line 78
> I assume symlinks are handled by nono

Interpretation/target: distinguish scope canonicalization from filesystem enforcement. Spec lines 79–83 assigns enforcement to nono/OS; `scope.ts:18–24,41–70` canonicalizes; `scope.test.ts:101–138` covers scope symlinks. Addressed. Real access assertions remain an integration gate, including F01's separately discovered missing writes.

### R09 — thread 4818168464; specification outdated line 84
> This sounds like we have this under control. We can just document compatibility. Nothing more

Interpretation/target: tested compatibility, not runtime version enforcement or plugin-managed updates. Spec lines 87–93 and `nono.ts:76–102` do not compare installed versions. Addressed for v1's current design; R28 is separately retained for reconsideration.

### R10 — thread 4818174665; specification line 106
> We probably don’t have the absolute path for nono and I believe we don’t need that. We require it is properly installed

Interpretation/target: users should only need nono installed on daemon PATH. `nono.ts:53–74` discovers/canonicalizes it. The technical belief that the launch field accepts a bare executable is not adopted: pinned SDK `lifecycle.d.ts:64–70` requires an absolute executable. User-setup concern addressed; no configured absolute path is required.

### R11 — thread 4818177362; specification outdated line 89
> Where does that come from? Do you have any evidence?

Historical target: Paseo initially launches OpenCode in `opencode-home`. Current spec line 98 cites the public hook contract; “Run the harness behind a launch wrap” states that directory is under Paseo home. Evidence supplied; answered, not inferred as a request to grant that directory.

### R12 — thread 4818187867; specification line 114
> Does nono have interactive file permissions? If yes, we can file an GitHub issue to connect it with Paseo if possible

R12.1 asks whether support exists; pinned nono 0.83.0 CLI has opt-in capability elevation and the supervisor documents Linux approvals. R12.2 asks for a future integration issue if supported; existing open issue #11 explicitly follows this comment. Addressed as follow-up, not implemented or added to v1 acceptance.

### R13 — thread 4818195461; specification outdated line 130
> How does that work with our approach? We want to have control over opencode

Interpretation/target: explain retained control, not invent a replacement transport. Spec lines 148–157 and SDK `lifecycle.d.ts:132–138` retain Paseo's command/process lifecycle; the plugin returns the prefix at `apply-profile.ts:37`. Answered by contract; no extra control requirement is inferred from this question.

### R14 — thread 4818221496; README line 1
> This should be rewritten. It does not fit what we know anymore

Interpretation/target: rewrite README around the implemented OpenCode-only feature, installation, tested compatibility and exclusions. Proof: complete README comparison with runtime evidence. Open: F05 / Task 04.

### R15 — thread 4818997631; obsolete scaffold task line 149
> Latest version is 12.26. check the other versions too

R15.1 requires pnpm 12.26; R15.2 requires checking other versions. `package.json:5,12–18` and plan lines 9,40–42 record exact selected versions and the dated registry check. Addressed as a historical version check, not a claim that those are today's latest releases. Runtime compatibility pins were deliberately retained rather than arbitrarily upgraded.

### R16 — thread 4819004189; obsolete scaffold task line 105
> Why is it necessary to write some boilerplate code like this yourself? Isn’t there a better way?

Historical target: a custom configurable artifact copier and generated forwarding entrypoint. `scripts/build.mjs:12–25` now uses esbuild on the actual source and copies the manifest; the synthetic build API/test was removed. Addressed; no inference that normal package configuration must also be generated.

### R17 — thread 4819013384; obsolete workspace-scope task line 25
> I don’t understand what’s the goal here. Don’t we get all this information via paseo’s hooks?

Interpretation/target: use hook context/Paseo workspace information, not Git-root rediscovery; addressed by `index.server.ts:9–11` and `apply-profile.ts:48–56`. No broader workspace-discovery mechanism is authorized. The task's descriptor-property error is a separate review-origin observation, O03, not an additional instruction inferred from this quote.

### R18 — thread 4819020940; obsolete prerequisite task line 34
> I don’t get the unrelated part in the test

Interpretation/target: keep prerequisite and argument behavior at their owning layer instead of unrelated assertions. Implementation Task 01 line 33 separates ownership; `nono.test.ts:105–147` covers the check/vector and hook tests cover composition. Addressed; necessary valid fixture setup is not treated as an unrelated assertion.

### R19 — thread 4819036414; obsolete prerequisite task line 61
> Why do we need paths to find the executable? I thought you simply run ‘which’ and we are done

Interpretation/target: discover the installed executable without user-supplied path configuration. Addressed by `nono.ts:53–74` and `nono.test.ts:91–103`. A dependency on the external `which` command is not required; absolute output is required by the pinned SDK as recorded for R10.

### R20 — thread 4819042154; obsolete prerequisite task line 89
> I don’t get the assertion. This is all fake code. What does this do we want to achieve here?

Interpretation/target: assert observable prerequisite behavior, not a duplicated fabricated expectation. `nono.test.ts:105–119,149–219,221–241` exercises real subprocess fixtures and observable errors/cancellation. Real pack behavior belongs to integration; unit doubles are not claimed as runtime proof. Addressed in the replacement tests.

### R21 — thread 4819045650; obsolete profile-wrap task line 59
> Weak, horrible naming

Interpretation/target: replace project-owned wrapper vocabulary with profile-application/effect names. Current module paths, `applyProfile`, and private `buildNonoArguments` do so. Addressed for this older source; the later, more specific R25/R27/R29/R32 requests remain independently open under F04.

### R22 — thread 4819054312; obsolete profile-wrap task line 260
> What are we testing here? This seems to have zero value to me

Interpretation/target: replace low-value duplicated checks with concrete owning-layer behavior. Current scope/prerequisite tests and integration's fresh-token copy assertions supply observable outcomes (`scope.test.ts:22–138`, `nono.test.ts:105–241`, integration lines 412–460). Addressed by replacement; F01 independently identifies an integrity-coverage gap.

### R23 — thread 4832926815; integration task outdated line 25
> This should be executed within the docker container, right? We are not bloating our executing system

R23.1 requires setup via container execution; R23.2 requires runtime state/fixtures/worktrees to stay in-container. Integration lines 305–318 and 809–815 execute `/fixtures/setup.mjs` as the test user; setup lines 44–108 use container paths. Addressed in code; Task 03 acceptance is still pending.

#### R23-N2 — second note in thread 4832926815
> Updated Task 03 in 5b58692. Setup explicitly executes via container.exec; runtime fixtures, worktrees, workspace state, and daemon home stay inside Docker.

Interpretation/target: verify the claimed task correction and current isolation. Implementation Task 03 line 25 and the R23 code evidence agree. Confirmed as a documentation correction, not a claim that `5b58692` implemented the suite or proved a passing run.

### R24 — thread 4832961914; integration task line 30
> I don’t get the scenarios. Things that I’d test:
>
> - run cat on a file inside work dir and write result to a result file - expected success
> - run cat on a file outside work dir and write result to a result file - expected failure

R24.1 requires successful inside copying with real bytes; integration lines 412–420 do this. R24.2 requires outside read-copy denial with results in the granted worktree; lines 433–450 and 739–750 implement this. Addressed in test intent/code; exit/timeline assumptions and actual results are not independently validated by a recorded run.

#### R24-N2 — second note in thread 4832961914
> Updated Task 03 in 5b58692 with the exact cat INPUT > RESULT cases: an inside-worktree copy must succeed with matching bytes; denied outside inputs must fail with a permission error and an empty result inside the allowed worktree.

Interpretation/target: verify exact acceptance wording. Implementation Task 03 lines 32–33 contains matching bytes, permission failure and empty-result requirements; integration lines 412–450 implements the cases. Documentation/code correspondence confirmed; not proof of runtime acceptance.

### R25 — thread 4848910053; apply-profile line 40
> Keep it simple
>
> ```suggestion
> async function resolveWorkspaceDirectory(
> ```

Interpretation/target: use the explicit shorter private helper name. Open: F04 / Task 02. Proof: declaration and call site renamed without losing the attached-workspace/null contract.

### R26 — thread 4848914568; apply-profile line 28
> When can this happen?

Interpretation/target: explain conflicting launch arguments. An earlier hook/plugin can set a different wrap; SDK `lifecycle.d.ts:64–70` requires rejection. Wraps are not saved (`:132–138`), so simple reopen is not itself the source. `apply-profile.test.ts:338–358` covers the refusal. Answered; no new multi-plugin integration suite is required.

### R27 — thread 4848944264; nono line 27
> Doesn't something like this fit better?
>
> ```suggestion
> export async function buildNonoLaunchCommand(
> ```

Interpretation/target: use the requested exported operation name for discovery/checking/launch preparation; document those effects rather than imply pure string concatenation. Open: F04 / Task 02. The private argument builder remains separate; old-plan naming is not grounds to reject the request.

### R28 — thread 4848976088; nono line 87
> Isn't this something we can cover in our plugin?

Interpretation/target: reconsider plugin handling of a missing/unusable pack. Initial ambiguity between checking and installing was clarified by U02. Current code checks and supplies repair instructions; the spec excludes installation. Open: D01, requires `/brainstorm`; no installer fix is approved.

### R29 — thread 4849020219; scope line 14
> The description states this is about the workspace.
> This doesn't fit the function name.

Interpretation/target: align the resolver's name and contract with workspace-derived scope and explicitly retain standalone fallback. Open: F04 / Task 02 (`resolveWorkspaceScope`). No rename of a workspace to a sandbox or new domain concept is authorized.

### R30 — thread 4849024061; scope line 15
> Directories should not be thrown around as strings

Interpretation/target: pass typed directory values internally. U04 confirms a project-owned path/directory type if no suitable standard type exists. Open: F03 / Task 02. Proof: raw SDK strings cannot be passed directly to internal containment/launch APIs.

### R31 — thread 4849026103; scope line 33
> Weak types for the params

Interpretation/target: strengthen containment inputs with the validated directory type and explicit parameter roles. Open: F03 / Task 02. Do not reject this requirement because the sole current call site is correct.

### R32 — thread 4849031099; scope line 41
> I don't get what label should mean in this context

Interpretation/target: make the diagnostic directory role explicit and constrain its values; keep contextual errors. Open: F04 / Task 02. Proof: no generic `label: string` parameter remains in this validation path.

### U01 — review request
> Use the review-code skill.

Outcome: read-only application review, required Explore investigations, no verification runs, findings before plan, plan-only ownership, publication through git-publish, and no GitHub replies without separate approval.

### U02 — clarification of R28
> Reconsider the spec

Outcome: D01 remains open for design reconciliation; the automatic-installation non-goal is not used as a verdict against R28.

### U03 — request to explain the type options
> I don’t get the options. Please elaborate

Outcome: explained a validated path value versus a directory object, then answered the standard-type question using Node's actual types. Explanation supplied; no larger object framework was inferred.

### U04 — directory-type direction
> Are there no standard types for this? If not, we can introduce a directory / path type

Outcome: `PathLike` and file URLs do not encode the validated-directory contract; introduce the small local type in Task 02. This authorizes the type direction, not implementation during review.

### U05 — plan approval
> Write the fix plan

Outcome: this numbered round and its task files. No authorization to implement, post replies, resolve GitHub threads, or edit the existing untracked progress note.

### O01 — review-origin coverage observation
> Existing-file write denial is untested.

Target/outcome/proof: F01 and Task 01; writes must target the existing fixtures and symlink, with trusted byte comparisons.

### O02 — review-origin layout observation
> The integration layout masks a bridge-access risk.

Target/outcome/proof: F02, Task 05, and resumed Task 03. The initial hypothesis is now a confirmed generated-bridge startup failure in the ordinary container layout. The approved read-grant design awaits implementation and fresh acceptance; no user production failure or passing compatibility is inferred.

### O03 — review-origin task API correction
> The refreshed-workspace task instruction names the wrong descriptor property.

Target/outcome/proof: F05 and planning erratum 1. The source correctly uses `refresh().workspaceDirectory`; `.directory` belongs to the handle. Preserve this correction without rewriting historical implementation tasks to carry review work.

## Changed-code audit and rejected candidates

| Changed exported TypeScript declaration | Contract evidence / disposition |
|---|---|
| `src/index.server.ts:8,13` — default contribution | Lines 4–7 document hook registration and cleanup. Host-required filename/default export are explicit coding-guide exceptions. |
| `apply-profile.ts:15` — `applyProfile` | Lines 7–14 document provider selection, scope, refusal and pass-through. Retain meaningful contract after Task 02. |
| `nono.ts:13` — `PrepareNonoLaunchOptions` | Signal cancellation is documented at lines 14–15. Rename with its operation in Task 02; avoid filler description. |
| `nono.ts:27` — `prepareNonoLaunch` | Lines 18–26 describe discovery, checks and failures. Rename under F04; do not remove those effects from its contract. |
| `scope.ts:14` — `resolveProfileScope` | Lines 4–13 describe scope selection and canonicalization. Redistribute validation documentation to the new directory constructor under F03. |

The unit and integration test modules export no declarations. No changed TypeScript function-like body exceeds 40 physical lines. The embedded `/proc` inspection program is JavaScript inside a template string, not a TypeScript function body; no size-rule exception is claimed for it. Workers must repeat the audit for their final diff.

No changed identifier was found to require an undefined domain concept: profile application and workspace directory use the glossary; directory/path validation is an effect-named technical mechanism. A provisional context and agreed glossary are not contradictory. Do not add glossary entries, ADRs, maps, or documentation generators merely to satisfy an audit.

The following candidates were not accepted as demonstrated bugs:

- The protocol defines shell `detail.exitCode`, while integration reads `metadata.exit`. No pinned adapter producer or captured timeline proves whether both are populated. Record the actual producer output during Task 03; do not claim a confirmed broken test from the type alone.
- The presence of `PASEO_AGENT_ID`, provider normalization, and the exact OpenCode 2.3.2 shell-tool name could not be established from the available runtime evidence. Do not substitute older-version knowledge or remove associations to make tests pass.
- Entry-point, CLI-output, image-tool, pack-grant, and provider-schema concerns were conditional, not traced failures. The real integration gate must validate these; no speculative production change is authorized.
- Running integration without rebuilding could use old `dist`, but the approved acceptance sequence explicitly builds first. No additional freshness framework or duplicate manifest-value tests are required.
- PATH permission failures fail closed with “not found on daemon PATH”; no insecure fallback was found. Standard PATH semantics and raw workspace-refresh error propagation are not, on available evidence, independent correctness defects.
- Task-owned contents of the old/new accepted commits are equivalent; the rebase alone does not invalidate their provenance.

## Final requirement reconciliation

“Planned” means instructions exist, not that a fix has been implemented. “Code addressed” does not claim a passing runtime gate. Rows unrelated to F02 preserve the initial review dispositions; the dated current-status section above records subsequent acceptance of Tasks 01–02.

| Requirement ID | Finding | Disposition | Resolution evidence or explicit unresolved status |
|---|---|---|---|
| R01 | F05 | Planned | Task 04, architecture acceptance; current file still stale. |
| R02 | F05 | Planned | Task 04, descriptive context ownership; no context-removal inference. |
| R03 | F05 | Planned | Task 04, remove scaffolding instructions from architecture. |
| R04 | F05 | Planned | Task 04, concrete responsibility/process description. |
| R05 | F05 | Planned | Task 04, descriptive server-only integration. |
| R06 | F05 | Planned | Task 04, full-file architecture review. |
| R07 / R07.1 / R07.2 | — | Code/spec addressed | Spec 71–77; `apply-profile.test.ts:218–266`; runtime unaccepted. |
| R08 | — | Code/spec addressed | Spec 79–83; `scope.test.ts:101–138`; enforcement remains a real integration gate. |
| R09 | — | Code/spec addressed | Spec 87–93; no version comparison in `nono.ts:76–102`; R28 separately open. |
| R10 | — | Answered; bare-executable belief not adopted | SDK `lifecycle.d.ts:64–70`; `nono.ts:53–74`; user supplies no absolute path. |
| R11 | — | Evidence supplied | Spec 98; public hooks “Run the harness behind a launch wrap.” |
| R12 / R12.1 / R12.2 | — | Follow-up tracked | Existing open issue #11; pinned 0.83.0 capability-elevation option. |
| R13 | — | Answered by contract | Spec 148–157; SDK `lifecycle.d.ts:132–138`; `apply-profile.ts:37`. |
| R14 | F05 | Planned | Task 04, complete README acceptance; not yet rewritten. |
| R15 / R15.1 / R15.2 | — | Historical check recorded | Implementation plan 9,40–42; package 5,12–18; not a current-latest claim. |
| R16 | — | Replaced | `scripts/build.mjs:12–25` uses esbuild and the actual source entry. |
| R17 | — | Code addressed | `index.server.ts:9–11`; `apply-profile.ts:48–56`; task API correction tracked separately as O03. |
| R18 | — | Replacement tests addressed | Implementation Task 01:33; `nono.test.ts:105–147`; distinct hook composition tests. |
| R19 | — | Addressed without external `which` | `nono.ts:53–74`; `nono.test.ts:91–103`; no path configuration required. |
| R20 | — | Replacement tests addressed | `nono.test.ts:105–119,149–241`; real pack acceptance still pending. |
| R21 | — | Older naming concern addressed | Profile-application modules and operation names; later naming requests mapped separately. |
| R22 | — | Replacement coverage addressed | Scope/prerequisite owning-layer tests and integration 412–460; F01 remains independent. |
| R23 / R23.1 / R23.2 | — | Implemented, runtime unaccepted | Integration 305–318,809–815; setup 44–108. |
| R23-N2 | — | Task correction confirmed | Implementation Task 03:25; no passing-run or implementation-commit inference. |
| R24 / R24.1 / R24.2 | — | Implemented, runtime unaccepted | Integration 412–450,739–750; actual timeline/exit observations still required. |
| R24-N2 | — | Task/code correspondence confirmed | Implementation Task 03:32–33; integration 412–450. |
| R25 | F04 | Planned | Task 02, `resolveWorkspaceDirectory` declaration/call sites. |
| R26 | — | Reachability explained | Earlier hook can select a different wrap; SDK 64–70; hook test 338–358. |
| R27 | F04 | Planned | Task 02, `buildNonoLaunchCommand` declaration/imports. |
| R28 | D01 | Intentionally unresolved | Maintainer U02; `/brainstorm` must reconcile installation responsibility before code changes. |
| R29 | F04 | Planned | Task 02, `resolveWorkspaceScope` and standalone fallback contract. |
| R30 | F03 | Planned | Task 02, validated directory type; U04 confirms direction. |
| R31 | F03 | Planned | Task 02, typed/named containment inputs and static contract checks. |
| R32 | F04 | Planned | Task 02, explicit constrained directory-role parameter. |
| U01 | — | Review workflow followed | Read-only application investigation; plan-only changes; no verification runs. |
| U02 | D01 | Decision preserved | Spec reconsideration required; no installer task approved. |
| U03 | — | Explanation supplied | Ledger U03/U04; Node `PathLike` definition and distinction from `fs.Dir`. |
| U04 | F03 | Planned | Task 02, small local directory type; no dependency or filesystem framework. |
| U05 | F01–F05 | Plan delivered | This plan and four linked task files; no implementation or posting approval. |
| O01 | F01 | Planned | Task 01 acceptance; existing-fixture and symlink write denial. |
| O02 | F02 | Failure confirmed; design approved; runtime fix pending | Historical blocked Task 03 evidence; implement Task 05, then pass resumed Task 03 with bridge integrity and daemon-state assertions. |
| O03 | F05 | Documentation correction recorded | This plan's planning erratum 1; old implementation tasks remain historical. |

## GitHub replies and completion boundary

No replies or thread resolutions are authorized. [The exact draft reply batch](pr-replies.md) addresses the code/spec-resolved comments and preserves pending runtime/naming caveats. Obtain separate approval for that exact batch before posting. Replies must not resolve threads automatically.

At handoff, the reviewer commits owned artifacts on the scoped branch and publishes using git-publish after user review of the written amendment. This F02 amendment owns only `../../spec.md`, this index, Tasks 03–04, and new Task 05. Application code, tests, configuration, accepted-task checkbox edits, historical implementation tasks, existing failure/handoff artifacts, and the untracked progress note remain unchanged by this amendment. Publication does not authorize PR-comment replies or thread resolution.
