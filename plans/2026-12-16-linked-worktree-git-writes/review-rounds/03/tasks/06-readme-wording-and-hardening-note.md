# Task 6 — Reword the README and spec, and add the hardening note

**Objective:** Replace "regression" with "accepted wide permission" in the README and the spec, and
add a short README hardening note with an OpenCode `edit` permission example for the shared git
configuration.

**Findings:** F9 (PR thread 4979689291) and the harness mitigation (threads 4979701637,
4979712165).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 5 (the ADR wording this
task must match). Documentation-only: no application checks.

## Files

- Modify: `README.md`
- Modify: `plans/2026-12-16-linked-worktree-git-writes/spec.md`

## Context

- `README.md` line ~100: "**Accepted regression:** the agent can write the shared git
  configuration …".
- `spec.md` uses "regression" at lines ~14 ("explicitly accepted the security regression recorded
  under "Security implications""), ~27 ("this is an accepted regression"), and ~101 ("**Accepted
  regression: shared git configuration is agent-writable.**"). The operator approved changing the
  approved spec's wording (decision D3).
- The mitigation for config and hook planting is the harness's file-operation permission (decision
  D4). OpenCode's permission documentation (https://opencode.ai/docs/permissions/) describes the
  newer `permissions` array: ordered rules `{ "action", "resource", "effect" }`; effects `allow`,
  `deny`, `ask`; `edit` covers the `edit`, `write`, and `patch` tools with the target path as the
  resource; `*` matches zero or more characters including `/`; the last matching rule wins. The
  page does not mention `.git` paths and does not document the older `permission` keys.

## Steps

- [x] **Re-read the OpenCode permissions page** (https://opencode.ai/docs/permissions/) before
  writing the example. Use only syntax that page documents. If the page has changed or no longer
  supports `edit` deny rules, stop and report instead of guessing.

- [x] **Reword the README bullet.** Replace "**Accepted regression:**" with "**Accepted wide
  permission:**". Keep the facts, drop "the sandbox no longer contains the agent against a host git
  invocation" in favour of the ADR's wording from Task 5 (the sandbox grant does not stop it; same
  exposure as a repo-root workspace). Keep the later bullet "**Accepted trade-off:**" as is.

- [x] **Add a hardening note** directly after the "Git in a linked-worktree workspace" bullet list
  and before "A normal repo-root workspace keeps broader access…", at most one short paragraph plus
  one fenced `jsonc` example. Content:
  - the sandbox grant cannot withhold the shared git configuration from the agent, so deny writes
    to it with the harness's file-operation permissions;
  - the example, adapted from the documented syntax, for example:
    ```jsonc
    {
      "permissions": [
        { "action": "edit", "resource": "*/.git/config", "effect": "deny" },
        { "action": "edit", "resource": "*/.git/hooks/*", "effect": "deny" },
        { "action": "edit", "resource": "*/.git/info/*", "effect": "deny" }
      ]
    }
    ```
    Adjust the patterns to what the docs support. State in one sentence that the rules are checked
    by OpenCode's tools, not enforced by the sandbox, and that the example has not been exercised
    against a linked worktree (do not claim it is verified).
  - one sentence that this applies to the shared git configuration of the repository the linked
    worktree belongs to, which lives outside the workspace.

- [x] **Reword the spec.** In `spec.md` replace each of the three uses of "regression" per the
  wording above ("accepted wide permission"; "security regression" becomes "wide permission").
  Keep the spec's revision banner. `grep -n -i "regression" plans/2026-12-16-linked-worktree-git-writes/spec.md`
  must print nothing.

- [x] **Check:**
  - `grep -n -i "regression" README.md` prints nothing;
  - README lines ≤ 100 columns; the JSON example parses as JSONC (comments aside);
  - `docs/features/profile-application.md` and `docs/ARCHITECTURE.md` do not contradict the new
    wording (`grep -rn -i "regression" docs README.md` outside historical plan files prints
    nothing).

- [x] **Commit:** `docs: call the shared git configuration access a wide permission and add a hardening note (#3)`
  — only the two files above. No `Co-Authored-By` line.
