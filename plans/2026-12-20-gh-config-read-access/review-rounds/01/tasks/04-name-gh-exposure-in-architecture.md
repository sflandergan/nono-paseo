# Task 04 — Name the gh credential exposure in the architecture trust boundary

**Objective:** Add one sentence to the "Process and trust boundary" section of
`docs/ARCHITECTURE.md` stating the accepted gh credential exposure and linking ADR 0005 (optional
improvement O3).

**Dependencies:** None.

**Files:**

- Modify: `docs/ARCHITECTURE.md`

**Context:** The first paragraph of "Process and trust boundary" ends with the git common directory
write grant and "(an accepted wide permission, see [ADR 0002](adr/0002-read-only-git-access-for-linked-worktrees.md))",
followed by "Paseo owns enable/disable and reopening, which affect agents opened afterwards." ADR
0005 and the README record that the agent can read the user's gh credential; this section does
not. The Ownership list already names the grant.

- [ ] **Step 1: Insert the sentence**

Between the ADR 0002 sentence and "Paseo owns enable/disable and reopening…", insert:

```text
The launch also grants read-only access to the host's GitHub CLI configuration directory, so the
agent can read the user's gh credential and act as the user on GitHub within that token's scopes,
as it can without the plugin (an accepted exposure, see
[ADR 0005](adr/0005-read-only-github-cli-configuration.md)).
```

Keep the surrounding sentences unchanged and the paragraph wrapped at the file's existing width.
Run `pnpm run format:check`; if it reports this file, run `pnpm run format` and keep only its
changes to it.

- [ ] **Step 2: Verify**

```bash
grep -n "ADR 0005" docs/ARCHITECTURE.md
ls docs/adr/0005-read-only-github-cli-configuration.md
pnpm run format:check
```

Expected: one `ADR 0005` match in the trust-boundary section, the ADR file exists, and the format
check passes. Documentation-only change; no other application checks are needed.

- [ ] **Step 3: Commit**

```bash
git add docs/ARCHITECTURE.md
git commit -m "Record the accepted gh credential exposure in the architecture trust boundary (#32)"
```
