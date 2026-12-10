# Review round 02 — exact draft PR replies

PR: <https://github.com/sflandergan/nono-paseo/pull/10>.

Prepared: 2026-12-10. Basis: Tasks 01–04 accepted at `0623f08` + `c428ec9`, `d621972`, `244c1b3`,
`9fdf1f2`.

**Approval status: not approved for posting.** Nothing in this file was posted, resolved, edited, or
deleted. The blockquote text under each `Body:` is the exact reply body; the `> ` prefix is only
formatting.

This batch drafts 47 inline-thread replies for the requirements resolved by Tasks 01–04: R01–R06,
R14, and R33–R72. Each `thread_id` was checked on 2026-12-10 against the live PR `reviewThreads`
list; every one below is an inline review-thread node ID. The PR has no top-level conversation
comments and no review bodies, so no drafted body replies to a top-level conversation comment.

Resolved IDs without a reply entry because they are not inline threads: U06 and U08 (maintainer
instructions, no thread), and O-N1, O-N7, O-N8 (review-origin observations; O-N1 is represented by
the documentation threads below, and O-N7/O-N8 are recorded in this round's `plan.md` audit and
supersession section).

## R01

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7AW84Y`
- Body:

> `docs/ARCHITECTURE.md` is now a descriptive document. It opens with what the plugin is and names
> nono (lines 1–7), then records ownership, the hook boundary, the component map, the process and
> trust boundary, and the installable artifact (lines 9–79). The earlier status/boundaries section
> that re-litigated the settled spec is gone.

## R02

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7AW9GG`
- Body:

> The provisional-context and implementation-order bullets were removed.
> `docs/ARCHITECTURE.md:5–7` links the Runtime Security context once, and the rest of the document
> describes the implemented structure.

## R03

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7AW9pU`
- Body:

> The feature-scoping instruction ("implement profile application first; do not scaffold future
> modules") is gone. `docs/ARCHITECTURE.md:9–15` now describes the ownership split and the hooks and
> components that exist, with no agent instructions.

## R04

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7AW9zI`
- Body:

> "Keep Paseo lifecycle integration separate from nono prerequisite checks and invocation" was
> removed. The hook boundary (`docs/ARCHITECTURE.md:17–26`) and the process and trust boundary
> (lines 49–70) now state concrete responsibilities and failure behavior.

## R05

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7AW-Ul`
- Body:

> The document is now a description, not a set of instructions. `docs/ARCHITECTURE.md:1–79`
> describes the plugin, its owners, hook, components, and trust boundary, and contains no imperative
> agent guidance.

## R06

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7AW-mi`
- Body:

> Same change: `docs/ARCHITECTURE.md:1–79` is descriptive. The instruction-style status and
> boundaries sections were replaced by an introduction and structural sections that do not tell
> agents what to implement.

## R14

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7AXLyF`
- Body:

> `README.md` was rewritten for users. It now explains what the plugin does (lines 1–4),
> prerequisites (6–22), build and install (24–42), effective filesystem access (56–84), the Paseo
> home and generated runtime directory (86–97), verification (99–109), and one issues link
> (111–113). The old planned-direction prose is gone.

## R33

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-l8S`
- Body:

> `docs/features/index.md` is now a pure index: one link to the profile-application module with a
> one-line description (lines 1–5). The detail paragraphs and agent instructions were removed.

## R34

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-oul`
- Body:

> The introduction now names nono and the official `nolabs-ai/opencode` profile and states what the
> plugin does in two sentences (`docs/ARCHITECTURE.md:3–7`). The ownership table at lines 9–15
> spells out the Paseo, nono, and nono-paseo responsibilities.

## R35

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-pUU`
- Body:

> The implementation-status heading and narrative were removed. `docs/ARCHITECTURE.md` now opens
> with the plugin description at line 3 and contains no status section.

## R36

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-rRt`
- Body:

> The macOS note is gone from `docs/ARCHITECTURE.md`. The document makes no claim about native
> macOS execution; that stays deferred to trying the plugin on macOS.

## R37

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-shh`
- Body:

> The Runtime Security glossary section was removed. `docs/ARCHITECTURE.md:5–7` links to
> `CONTEXT.md` for vocabulary, and the architecture document no longer restates domain terms.

## R38

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-t3z`
- Body:

> The verification-status section was removed. `docs/ARCHITECTURE.md` now ends with the source and
> installable-artifact section at lines 72–79; dated run facts live in the linked evidence artifact.

## R39

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-vuJ`
- Body:

> The detailed launch-flow/runbook material was removed. `docs/ARCHITECTURE.md:17–26` covers the
> hook boundary as structural guidance and lines 49–70 cover the process and trust boundary;
> operational steps now live in `README.md`.

## R40

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-wRo`
- Body:

> The feature/enforcement narrative was condensed out. `docs/ARCHITECTURE.md:49–70` now states the
> trust boundary and grant behavior structurally; user-facing feature detail belongs in the README
> and feature index.

## R41

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-zmZ`
- Body:

> `pnpm run build` is the explicit script invocation. Plain `pnpm build` resolves to the same
> `build` script, but the gate lists all four commands as `pnpm run …` for consistency
> (`docs/TESTING.md:7–12`). The build stays in the gate because the integration suite runs the built
> `dist/` (lines 14–18).

## R42

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-07w`
- Body:

> The test count and the reference to the specific acceptance run were removed. `docs/TESTING.md:14–18`
> now describes the runner and test location without a number that ages.

## R43

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-2Hv`
- Body:

> `docs/TESTING.md` was cut to the gate, integration shape, testing rules, unavailable-check policy,
> and an evidence link (lines 1–64). The narrative and duplicated run facts were removed.

## R44

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-2SC`
- Body:

> `docs/ARCHITECTURE.md` was reduced to the non-obvious structure: ownership, hook boundary,
> components, trust boundary, and artifact (lines 1–79). Status, glossary, runbook, and feature
> narration were removed.

## R45

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-3Hn`
- Body:

> The version numbers were removed. `docs/TESTING.md:25–35` describes the integration gate's shape
> without pins; the dated tool versions are recorded in the evidence artifact.

## R46

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-4DJ`
- Body:

> The per-test enumeration was removed. `docs/TESTING.md:25–35` now states the gate shape and where
> the tests live; individual behavior is documented in the scenario files under
> `test/integration/scenarios/`.

## R47

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B-6aQ`
- Body:

> The acceptance report was removed. `docs/TESTING.md:61–64` now points to the dated evidence
> instead of embedding run output.

## R48

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_AQv`
- Body:

> `decodePlan` is now `decodeScriptedTurnPlan` at `test/integration/fixtures/model-server.mjs:51`.
> Its JSDoc at lines 43–50 states the input (messages carrying a scripted turn plan), the backward
> scan, and the returned `{ messageIndex, plan }` or `null`.

## R49

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_CCG`
- Body:

> `completionFor` is now `scriptedCompletion` at `test/integration/fixtures/model-server.mjs:96`,
> documented at lines 88–95 with the command-replay behavior and the
> `PROFILE_APPLICATION_DONE:<token>` result.

## R50

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_Eqy`
- Body:

> `test/integration/fixtures/model-server.mjs` now opens with a JSDoc block (lines 1–11) covering
> its purpose, inputs, outputs, request log, and invocation.

## R51

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_E1N`
- Body:

> `test/integration/fixtures/setup.mjs` now opens with a JSDoc block (lines 1–10) covering its
> purpose, inputs, filesystem effects, and the `SETUP_RESULT` output.

## R52

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_Igj`
- Body:

> The legacy-builder note now sits at the top of `test/integration/Dockerfile` (lines 1–7): it
> explains that Testcontainers may use the non-BuildKit builder, which discards build-time writes to
> the `/home/paseo` volume, and that the runtime command materializes the payload from `/opt`. The
> final stage is `USER paseo` (line 70). The refactored suite was re-run in the recorded 2026-12-09
> ordinary-layout run (10/10 integration tests in a Docker-on-macOS Linux container); native macOS
> execution remains unverified.

## R53

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_Lo4`
- Body:

> The former inline `String.raw` program is now a documented fixture,
> `test/integration/fixtures/inspect-servers.mjs` (JSDoc lines 1–11), which reports OpenCode server
> processes and their ancestry from `/proc` as JSON. It runs inside the container as a Node program,
> so its purpose and output shape are reviewable in one place; no lint dependency was added.

## R54

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_L0T`
- Body:

> The second inline `String.raw` program is now
> `test/integration/fixtures/inspect-runtime-directory.mjs` (JSDoc lines 1–9), invoked as
> `node /fixtures/inspect-runtime-directory.mjs <PASEO_HOME>` and returning
> `{ directory, entries, error }`. It is copied into the container with the other fixtures; no lint
> dependency was added.

## R55

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_O5c`
- Body:

> `test/integration/profile-application.test.ts` is now a 73-line orchestrator: container and
> environment setup live in `test/integration/support/`, and each scenario has its own module under
> `test/integration/scenarios/` (allowed-worktree, denied-paths, nono-server, bridge,
> bridge-integrity, reopen, missing-pack, disable-enable, teardown). The refactor was re-run in the
> recorded 2026-12-09 ordinary-layout integration run: 10/10 tests passed in a Docker-on-macOS Linux
> container. The earlier ordinary-layout bridge `package.json` `EACCES` failure under a `running`
> status is retained as history in the review round 01 evidence; the dated round 02 passing run is
> the current evidence, `status: running` alone is still not enforcement proof, and native macOS
> execution remains unverified.

## R56

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_Wdi`
- Body:

> The test is now `an agent whose provider is not OpenCode opens unmodified` at
> `test/runtime-security/profile-application/apply-profile.test.ts:177`. It calls `applyProfile`
> directly with a `claude-code` provider and asserts the result deep-equals the request; the inert
> fixture and environment setup was removed.

## R57

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_W-t`
- Body:

> The custom-provider case is now `a provider id that only resembles opencode opens unmodified` at
> `apply-profile.test.ts:184`. The invalid-home setup was inert because non-OpenCode providers return
> before `PASEO_HOME` is read; the replacement states the provider-mismatch intent directly.

## R58

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_YjT`
- Body:

> The terminology is now Paseo home throughout: `PASEO_HOME`, `readPaseoHome`, `resolvePaseoHome`,
> and "Paseo home directory" in errors and roles
> (`src/runtime-security/profile-application/bridge-directory.ts:17–39`,
> `directory-path.ts:16–21`). The corresponding test is `a missing Paseo home prevents an OpenCode
> launch` at `apply-profile.test.ts:191`.

## R59

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_Zii`
- Body:

> Adopted as `an invalid Paseo home prevents an OpenCode launch and is not created` at
> `apply-profile.test.ts:214`, using the Paseo-home naming from the terminology fix. It asserts the
> rejection message and that the missing directory was not created.

## R60

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_aN3`
- Body:

> The "bridge read grant" term was replaced with the effect-named "read-only launch grant" for the
> generated OpenCode runtime directory. The test is now `an agent-supplied Paseo home cannot change
> the read-only launch grant` at `apply-profile.test.ts:239`; it asserts the `--read` argument is the
> plugin's trusted generated runtime directory, not the agent-supplied path.

## R61

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_cY8`
- Body:

> The test is now `re-applying the profile to an already-wrapped OpenCode request keeps the same
> wrap` at `apply-profile.test.ts:466`. It applies `applyProfile` twice and asserts the second
> result's `wrap` equals the first, which states the retained-wrap behavior directly.

## R62

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_dBa`
- Body:

> The public Paseo SDK hook chain allows an earlier `agent.open.before` hook or the caller to set
> `wrap`; `PluginLaunchWrap` requires a later hook to return the same wrap or fail the open. That
> explanation is now a comment above `a wrap set by an earlier hook or caller makes the OpenCode
> launch fail` at `apply-profile.test.ts:441–444`, which asserts the refusal and that the request is
> unchanged.

## R63

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_edC`
- Body:

> The exported resolver is now `resolveGeneratedOpenCodeRuntimeDirectory` at
> `src/runtime-security/profile-application/bridge-directory.ts:17`. Its JSDoc, error text, tests,
> and docs use "Paseo home directory" and "generated OpenCode runtime directory". The module filename
> and its test file keep the old word; the exported contract and all user-facing text use the new
> term.

## R64

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_jro`
- Body:

> The test is now `a file path is rejected as not a directory` at `directory-path.test.ts:60`. It
> asserts the not-a-directory error without restating the diagnostic directory role, which was the
> confusing part of the description.

## R65

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_kxY`
- Body:

> The duplicated environment helper was replaced by one shared `withPluginEnvironment` in
> `test/runtime-security/profile-application/plugin-environment.ts:8`, imported by
> `apply-profile.test.ts`, `bridge-directory.test.ts`, and `nono.test.ts`. The local `withDaemonPath`
> duplicate in `nono.test.ts` was removed.

## R66

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_l4i`
- Body:

> The unsupported claim was removed. The test is now `checking the official OpenCode profile runs
> nono profile show` at `nono.test.ts:144`, and the source JSDoc in `nono.ts:29–33` says the
> installed profile is inspected with `nono profile show`, not that anything is installed.

## R67

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_o5x`
- Body:

> `AGENTS.md` now keeps only agent instructions. The feature narrative was replaced by a link to
> `docs/features/index.md` at lines 5–8, so the per-session entry point stays short and does not
> duplicate the feature index.

## R68

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_p5e`
- Body:

> The Status section was removed. `README.md:6` now begins the Prerequisites section, and the README
> has no implementation-status section.

## R69

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_qo_`
- Body:

> The implementation-status/acceptance report was removed from the README. The file now serves users
> (what the plugin does, prerequisites, install, access, verification) and links the dated evidence
> at lines 105–109.

## R70

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_rrv`
- Body:

> The Follow-ups issue list was deleted. `README.md:111–113` now has one Issues section with the
> repository URL, with no duplicated issue index.

## R71

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_tWs`
- Body:

> The pinned pnpm version was removed. `README.md:26` now says "Node.js and pnpm are required"
> without a version that ages.

## R72

- Target type: inline thread
- `thread_id`: `PRRT_kwDOWIIyZc7B_vWC`
- Body:

> The "does not provide…" catalogue was removed. `README.md:75–84` now states the additive read-only
> grant and the sandbox boundary as behavior, so limitations follow from the described access rather
> than a separate non-goal list.

## Excluded threads and IDs

- R28 — `PRRT_kwDOWIIyZc7BeXLd` ("Isn't this something we can cover in our plugin?"):
  installation responsibility remains intentionally unresolved under D01; no installer design or
  behavior was decided by this round.
- D01 — decision ID for the R28 installation question, not a PR thread; excluded for the same
  reason.
- R26 — `PRRT_kwDOWIIyZc7BeOL6` ("When can this happen?"): not among this round's resolved IDs; the
  round-01 draft batch already contains an R26 reply explaining the earlier-hook `wrap` case, and the
  behavior did not change in Tasks 01–04.
- R07–R13, R15–R25, R27, R29–R32 — earlier source items outside this round's resolved set. The
  R07–R13 and R15–R24 items were already addressed or drafted in earlier work; R25, R27, and
  R29–R32 remain open on the PR and are not claimed as resolved by Tasks 01–04.

## Approval boundary

**Approval status: not approved for posting.** Posting requires a separate explicit approval of this
exact batch — every `thread_id`, target type, and body above, as one batch. Approval to implement the
plan or to write these drafts does not authorize posting. Posting does not resolve threads
automatically; resolving any thread requires separate explicit approval. Do not post a subset or an
edited body under a batch approval.
