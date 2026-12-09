# Task 05: Draft PR replies for resolved threads

**Objective:** Write exact reply drafts for every PR thread resolved by this round, with nothing
posted.

**Findings / requirement IDs:** D6; all requirement IDs resolved by Tasks 01–04 (R01–R06, R14,
R33–R72, U06, U08, O-N1, O-N7, O-N8). R28 and D01 remain intentionally unresolved and are excluded.

**Dependencies:** Tasks 01–04 accepted, so each reply can point at final files and recorded evidence.

## Files

- `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/02/pr-replies.md` — new file.

Do not modify any other file. Do not call the GitHub reply helper, resolve, edit or delete any
thread or comment.

## Steps

- [ ] Read this round's `plan.md` ledger and mapping, and the final diff of Tasks 01–04.
- [ ] Draft one entry per resolved thread with: target type (`inline thread`), exact `thread_id`, and an exact body. Group entries under the requirement ID so each is traceable.
- [ ] Keep each body factual: name the final file and section or lines, state what changed, and avoid claiming native macOS verification, passing integration for anything not actually run, or resolution of the installation-design question.
- [ ] Exclude R28 (`Isn't this something we can cover in our plugin?`) and D01 because installation responsibility is intentionally unresolved. Exclude any thread whose requirement remains open after Tasks 01–04.
- [ ] For replies touching runtime behavior, cite the recorded ordinary-layout passing run and the earlier bridge failure as history; never claim that `status: running` proves enforcement.
- [ ] At the end of the file, state: “Approval status: not approved for posting,” that posting requires a separate explicit approval of the exact batch, and that posting does not resolve threads automatically.
- [ ] Verify every `thread_id` appears in the fetched PR thread list and no body replies to a top-level conversation comment.

## Verification and acceptance evidence

Documentation-only task: no application checks and no GitHub writes. Record the count of drafted
entries, the excluded IDs with reasons, and the approval boundary statement.

## Commit

Stage only this round's `pr-replies.md`. Commit:

```text
docs: draft review round 02 replies
```
