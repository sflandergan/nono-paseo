# Task 01: Move the manual macOS check out of the testing guide

**Objective:** Remove the manual macOS Playwright procedure from `docs/TESTING.md` and make Task 04
of the implementation plan its only copy.

**Finding:** F1, PR #49 thread `5035438684`: "This file is general agent testing guidance. This
doesn't belong here."

**Files:**
- Modify: `docs/TESTING.md`
- Modify: `plans/2026-12-23-opencode-playwright-profile/spec.md`
- Modify: `plans/2026-12-23-opencode-playwright-profile/tasks/04-verify-integration-and-document-acceptance.md`

**Dependencies:** None.

## Constraints

- Leave everything above the removed section in `docs/TESTING.md` unchanged.
- Do not change the procedure's commands, expected results, or recording instructions in Task 04.
- Do not add the procedure to any other document.

- [x] **Step 1: Remove the section from the testing guide**

In `docs/TESTING.md`, delete everything from the heading `## Manual macOS Playwright acceptance`
(line 56) to the end of the file, and the blank line before the heading. The file then ends with:

```markdown
- Name the triggering situation and expected behavior, not change history or internal labels.
```

- [x] **Step 2: Correct the spec's documentation list**

In the Documentation section of `spec.md`, replace:

```markdown
With the implementation, update `docs/ARCHITECTURE.md`, `docs/features/profile-application.md`,
`docs/features/index.md`, and `docs/TESTING.md` (the manual macOS check). The feature map states the
two project-side requirements: Chromium runs with `--no-sandbox`, which Playwright passes by default,
and the full Chrome for Testing build needs `--disable-gpu`.
```

with:

```markdown
With the implementation, update `docs/ARCHITECTURE.md`, `docs/features/profile-application.md`, and
`docs/features/index.md`. The feature map states the two project-side requirements: Chromium runs
with `--no-sandbox`, which Playwright passes by default, and the full Chrome for Testing build needs
`--disable-gpu`.
```

Keep the three manual checks in the spec's Testing section.

- [x] **Step 3: Make Task 04 the home of the procedure**

In `tasks/04-verify-integration-and-document-acceptance.md` of the implementation plan:

1. Delete this line from **Files**:

   ```markdown
   - Modify: `docs/TESTING.md`
   ```

2. In **Interfaces**, replace `current architecture/feature/testing documentation` with
   `current architecture/feature documentation`.

3. Replace the Step 4 heading and its introduction:

   ```markdown
   - [x] **Step 4: Document the manual macOS acceptance procedure**

   Append this complete section to `docs/TESTING.md`:
   ```

   with:

   ```markdown
   - [x] **Step 4: Read the manual macOS acceptance procedure**

   Step 6 runs this procedure. This file holds its only copy:
   ```

4. In Step 6, replace:

   ```markdown
   Follow `docs/TESTING.md` → `Manual macOS Playwright acceptance` exactly as inserted in Step 4. Confirm
   ```

   with:

   ```markdown
   Follow the `Manual macOS Playwright acceptance` procedure in Step 4 exactly. Confirm
   ```

5. In the Step 7 `git add` command, remove `docs/TESTING.md`.

6. In Step 7, replace `only the seven owned files are committed` with
   `only the six owned files are committed`.

- [x] **Step 4: Check the result**

```bash
grep -n "Manual macOS" docs/TESTING.md
grep -n "TESTING.md" plans/2026-12-23-opencode-playwright-profile/spec.md plans/2026-12-23-opencode-playwright-profile/tasks/04-verify-integration-and-document-acceptance.md
git diff --check
git diff --stat
```

Expected: both `grep` commands print nothing and exit 1, `git diff --check` prints nothing, and the
three files listed above are the only ones this task changed. Documentation-only changes need no
application checks.

- [x] **Step 5: Commit**

```bash
git add docs/TESTING.md plans/2026-12-23-opencode-playwright-profile/spec.md plans/2026-12-23-opencode-playwright-profile/tasks/04-verify-integration-and-document-acceptance.md
git commit -m "docs: keep the manual macOS check out of the general testing guide (#48)"
```
