# Task 03: Rewrite docs by audience

**Objective:** Make each documentation file serve one audience and contain only non-obvious, stable
information; keep volatile run facts in the linked evidence artifact.

**Findings / requirement IDs:** F-N1, F-N2, F-N3; R01, R02, R03, R04, R05, R06, R14, R33, R34,
R35, R36, R37, R38, R39, R40, R41, R42, R43, R44, R45, R46, R47, R67, R68, R69, R70, R71, R72;
O-N1. Decisions D3 (audience-split targeted rewrite in place) and D5 (working papers are not
authority for status sections).

**Dependencies:** Tasks 01 and 02 accepted, so the documented names, structure and recorded evidence
are final.

## Files

- `README.md`
- `AGENTS.md`
- `docs/ARCHITECTURE.md`
- `docs/TESTING.md`
- `docs/features/index.md`

Do not modify `src/**`, `test/**`, `spec.md`, `plan.md`, or any review artifact.

## Audience contract (decision D3)

- **Agent-facing instructions** (`AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`,
  `docs/features/index.md`) state only rules, structural boundaries and non-obvious constraints an
  agent needs before acting. No status, acceptance narrative, pinned versions, per-run counts, test
  inventories, glossaries or duplicated issue lists.
- **Human-facing user documentation** (`README.md`) explains what the plugin does, how to install
  and enable it, the effective filesystem grant and its non-obvious limitations, and where to find
  tested compatibility. Volatile version tables and the duplicate GitHub issue list are removed.
- State the security boundary as what is covered and what lies outside it, not as a catalogue of
  things the plugin does not do. Keep constraints that a user or agent would otherwise get wrong.
- One link to the dated evidence artifact is sufficient; do not restate its run facts in these files.

## Steps

- [ ] Read every owned file in full before editing, plus the current source and the recorded evidence.
- [ ] Apply decision D2 terminology wherever these files describe paths or grants: `Paseo home`/`PASEO_HOME`, generated OpenCode runtime directory, and read-only launch grant. Do not reintroduce “daemon home” or “bridge read grant”.
- [ ] `AGENTS.md`: keep only the standing rules that are loaded by every agent — working scope, branch and commit rules, ownership boundaries, permissions, verification baseline and where feature information lives. Remove the feature inventory and implementation-status paragraph; point to the feature index instead. Preserve all existing workflow, Git, permission and verification rules.
- [ ] `docs/ARCHITECTURE.md`: rewrite as structural guidance only — context boundary with a link to the glossary (no definitions), component ownership, public hook boundary, process and trust boundary, and source-versus-installable-artifact shape. Remove status, glossary, step-by-step launch flow, feature description and verification report sections.
- [ ] `docs/TESTING.md`: rewrite as the repository's verification authority — the four commands in order, where the unit suite lives, the shape of the disposable integration gate, artifact freshness, unavailable Docker/kernel policy, controller ownership, and a link to evidence. Remove version numbers, test counts, individual test descriptions, the recorded acceptance report and the statement that install output proves status.
- [ ] `README.md`: keep a short description, user prerequisites and install/enable commands without a volatile version table, the effective launch prefix, the grant and additive-read limitation, the standard-launcher `PASEO_HOME` requirement, plugin controls and reopen behavior, a link to tested compatibility evidence, and one verification pointer. Remove `## Status`, the `Acceptance:` paragraph, the pnpm version sentence, the eight-issue follow-up list, and the “does not do” prose. Keep non-obvious security constraints such as host tools being outside the sandbox.
- [ ] `docs/features/index.md`: reduce to a pure index that links to the implemented feature module. Remove status prose and plain agent instructions; do not create a placeholder capability map.
- [ ] Read each complete final file. Remove every sentence that does not impose a necessary rule, explain a necessary constraint, or give executable information. Check ownership, launch flow, compatibility and security-boundary descriptions against the implementation and evidence. Confirm no file still carries a status section, pinned versions, test counts, an acceptance report, a glossary, or a duplicated issue list.
- [ ] Check that no factual claim contradicts the recorded passing run, the native-macOS-unverified status, or the additive-grant limitation.

## Verification and acceptance evidence

Documentation-only task: no application checks. Record a complete-file comparison with exact file
names and sections, and state explicitly that typecheck, unit tests, build and integration were not
run for this task.

## Commit

Stage only the five owned documentation files. Commit:

```text
docs: split documentation by audience
```
