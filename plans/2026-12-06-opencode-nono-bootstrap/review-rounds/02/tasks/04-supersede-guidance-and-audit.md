# Task 04: Supersede stale working-paper guidance and record the audit

**Objective:** Remove the status-section instructions that conflict with the maintainer's document
rules, and record the final changed-code audit and supersession decisions in this round.

**Findings / requirement IDs:** F-N7, F-N8, F-N9; U06, O-N7, O-N8. Decision D5.

**Dependencies:** Tasks 01–03 accepted, so the final names and declarations are known. Earlier
numbered review artifacts are immutable and are not edited by this task.

## Files

- `plans/2026-12-06-opencode-nono-bootstrap/spec.md`
- `plans/2026-12-06-opencode-nono-bootstrap/plan.md`
- `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/02/plan.md` — append a final audit and
  supersession section only; do not rewrite existing sections.

Do not modify any earlier numbered review artifact, `src/**`, `test/**`, `README.md`, `docs/**`, or
`AGENTS.md`.

## Steps

- [ ] Read the complete current `spec.md` and `plan.md`. Locate the instruction to “retain an accurate implementation status” and the Task 04 wording “actual acceptance status”.
- [ ] Replace those instructions with guidance to keep agent-facing documents structural and minimal and to leave volatile acceptance facts in the evidence artifact. Do not add new status requirements, installer behavior, or compatibility claims.
- [ ] Leave all earlier numbered review artifacts untouched. In this round's `plan.md`, append a section that states which working-paper instructions are superseded and that the maintainer's direct feedback is the current authority.
- [ ] Record the final changed-code audit in that appended section: enumerate every exported declaration in `src/` with exact path and line after Tasks 01–02, give a one-line contract for each, and state explicitly that no changed function-like body exceeds 40 physical lines. Include `src/index.server.ts` if it remains unchanged.
- [ ] Record that the legacy evidence header describing the earlier blocked run is historical, that the dated passing section is current, and that the header is not edited because earlier numbered review artifacts are immutable.
- [ ] Verify the appended section contains no link to an earlier numbered review artifact and no claim that a working paper is authoritative.

## Verification and acceptance evidence

Documentation-only task: no application checks. Record the exact old and new sentences for the
superseded guidance and the complete audit enumeration with paths and lines.

## Commit

Stage only the three owned plan files. Commit:

```text
docs: supersede stale status guidance and record audit
```
