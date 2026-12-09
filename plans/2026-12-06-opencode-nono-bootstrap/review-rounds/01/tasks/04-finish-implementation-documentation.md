# Task 04: Finish implementation documentation

**Objective:** Describe the actual OpenCode integration, setup, security boundary, and recorded verification without stale setup-stage claims.

**Findings / requirement IDs:** F05; R01, R02, R03, R04, R05, R06, R14, O03.

**Dependencies:** Accepted Tasks 01–02, Task 05, then resumed Task 03 and its fresh accepted runtime evidence. This finishes the already-required documentation deliverable; it does not reopen installation design or add functionality.

## Files

- Rewrite `README.md`.
- Rewrite `docs/ARCHITECTURE.md`.
- Update `docs/TESTING.md`.
- Update only the implementation-status description in `AGENTS.md`; preserve its workflow, permissions, Git, and verification rules.
- Correct the stale implementation/map statement in `docs/features/index.md`.
- Read this round's planning errata and actual `evidence.md`, the implementation, approved spec, coding/testing guides, context glossary and feature-documentation skill.
- Do not modify the original implementation plan/tasks, earlier review artifacts, glossaries/ADRs, application code, or the pre-existing untracked progress note.

## Steps

- [ ] Read the complete current contents of all five owned files before editing.
- [ ] Write architecture as a description: Runtime Security context, component/package responsibilities, public hook and typed-directory flow, Paseo-owned dedicated server/lifecycle, nono enforcement, and source versus generated installable artifact. Remove scaffolding/order instructions and vague imperatives.
- [ ] Lead README with the implemented OpenCode-only capability and actual acceptance status. Describe Codex, Claude Code, private temporary storage, narrower policy, host-tool containment and credential protection as future work.
- [ ] Provide setup commands supported by recorded Task 03 results: user-installed nono/OpenCode/pack, daemon PATH discovery, build/install of `dist`, plugin controls, and reopen behavior. Explain that no absolute executable configuration is required from the user.
- [ ] Explain pack installation/preparation trust and global plugin/skill wiring before the user installs it. Do not add automatic installation instructions or claim that R28's design is settled.
- [ ] Explain effective grants: workspace and `/tmp` read/write, generated `runtime/opencode` read access, inherited upstream pack grants, shared temporary paths, reachable credentials, and trusted preparation/host tools outside the sandbox.
- [ ] Document that an absent, disabled, or failed-to-load plugin supplies no enforcement hook and `running` alone proves neither prerequisites nor enforcement.
- [ ] State the verified daemon-home/bridge behavior from resumed Task 03, distinguishing it from the historical failed run. Document absolute plugin-process `PASEO_HOME` from standard launchers, custom homes, supported symlinked homes, refusal of redirected generated paths, and no whole-daemon-home grant. If runtime acceptance remains blocked, do not claim a working normal installation.
- [ ] Explain that `--read` is additive: bridge write denial is verified for the ordinary otherwise-ungranted layout, not guaranteed if another grant permits writes there. Do not recommend putting daemon state under `/tmp` or installing a managed bridge as the fix.
- [ ] Replace the testing guide's “no tests” and “integration undesigned” statements. Document unit-only `pnpm test`, separate integration, artifact building, container-targeted reload/status, real turns, bounded diagnostics, and unavailable Docker/kernel behavior.
- [ ] Preserve the existing repository baseline and the spec's disposable-daemon ownership. Do not add a separate transport suite or a smoke gate on the user's existing daemon.
- [ ] State actual native macOS verification status separately from Linux-in-Docker results.
- [ ] Correct the AGENTS implementation-status sentence without loosening any standing rule.
- [ ] Correct the feature index so absence of capability maps is not described as absence of implemented source. Do not create a feature map merely to remove the stale sentence: the one feature-module root is already clear and no qualifying ADR requires a map.
- [ ] Use this round's planning errata for the actual `refresh().workspaceDirectory` property, required pnpm build-approval file, and historical status/provenance. Do not alter the historical implementation tasks to insert review work.
- [ ] Read every complete final file against source, spec, and actual evidence. Remove obsolete claims, duplicated roadmap/status text, unsupported guarantees, and sentences that impose no necessary rule, explain no necessary constraint, or provide no executable information.

## Verification and acceptance evidence

Documentation-only changes require no application checks. Consume Task 03's recorded results; do not rerun or invent them.

Record the full-content comparison:

- Every setup command is backed by the named runtime evidence.
- Architecture is descriptive and has concrete ownership/process boundaries.
- README, testing guidance and AGENTS have consistent factual status.
- All four package commands, disposable plugin reload/status and real-turn acceptance agree across the guides.
- No claim of whole-workspace containment, credential protection, per-agent temporary isolation, native macOS verification, automatic installation, or unsupported compatibility is introduced.
- Generated-asset reads are distinguished from daemon-state access; no universal bridge immutability claim or unsupported relocation/setup workaround is introduced.
- R01–R06 and R14 each map to the specific final section that addresses them; the API correction O03 remains explicit in this round's planning errata.
- R28 remains unresolved for spec/design reconciliation unless a separate approved design has been supplied.

## Commit

Stage only the five owned documentation files and commit:

```text
docs: describe the implemented OpenCode security boundary
```
