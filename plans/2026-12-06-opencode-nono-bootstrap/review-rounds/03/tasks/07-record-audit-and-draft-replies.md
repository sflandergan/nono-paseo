# Task 07: Record the audit and draft PR replies

**Objective:** Record this round's changed-code audit and verification, and draft exact, unposted PR
replies for the threads the round resolves.

**Findings / requirement IDs:** all (closure evidence); reply drafts for N03–N20, T02, T30, T32, T33,
T41, and the answer-only threads N01 and N02.

**Dependencies:** Tasks 01–06 accepted, and the controller's four-command gate run after Task 04.

## Files

Create in this round's directory only:

- `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/03/evidence.md`
- `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/03/pr-replies.md`

Do not modify code, tests, other docs, or any earlier numbered round. Post nothing to GitHub and
resolve no thread.

## Steps

- [ ] `evidence.md`: record the dated results of `pnpm run typecheck`, `pnpm test`, `pnpm build`
  and `pnpm test:integration` supplied by the controller (exit codes and counts; Docker-on-macOS
  stated as container verification, not native macOS), each task's commit, and the changed-code audit:
  every changed exported TypeScript declaration with path and line, and confirmation that no changed
  function-like body exceeds 40 physical lines (or the concrete exception). Take the declaration list
  from the final diff, not from the task reports.
- [ ] `evidence.md`: record the final reconciliation table (requirement ID, finding, disposition,
  resolution evidence as file and lines or commit) for N01–N20 and the mapped T-items from `plan.md`.
- [ ] `pr-replies.md`: for each resolved thread, write the exact body and the live `thread_id`.
  Fetch the live thread list with `bash .claude/skills/github-pr-comments/scripts/fetch-pr-comments.sh`
  and use the numeric `thread_id` printed there; target type is `inline thread`. Replies cite the
  final file and lines or commit. N20, T02 and T32 explain that the SDK lets an earlier hook set
  `wrap` and a later hook must return the same wrap or fail (cite the SDK declaration), and that the
  branch now carries that explanation. N08 states plainly that the helper at that line is not
  exported and that it was renamed because its name was generic. N01 and N02 state the current
  35-line documents.
- [ ] Mark the file "not approved for posting" at the top. Do not post.

## Verification

Documentation-only: no application checks. Cross-check every `thread_id` in `pr-replies.md` against
the live fetch output and every cited line against the final files.

## Commit

```text
docs: record review round 03 evidence and draft replies
```
