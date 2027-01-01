# Task 04: Remove the directory-switch paragraph

**Objective:** The published README no longer carries the maintainer-only note about switching
from a directory install to the npm install.

**Depends on:** None

**Files:**
- Modify: `README.md` — Install section only

**Declarations:** None

**Flow:**

1. Delete the paragraph at `README.md:16-18`:

   > Switching from a directory install: remove the directory-installed plugin first with
   > `paseo plugin remove nono-paseo`, because both installs use the same plugin id, then run the
   > npm install. Existing directory installs are not migrated automatically.

2. Leave everything else in the Install section unchanged: the `npm:` install command, the `npm`
   on `PATH` sentence, the update sentence, and the enable/disable controls that follow. Keep the
   blank-line spacing consistent (one blank line between paragraphs).
3. Do not move the text anywhere else: round plan D3 records the deviation from
   `spec.md:131-132`, and the historical spec/task files stay untouched.

**Test scenarios:** None

**Constraints:**
- Documentation-only change: no other section, link, or wording changes in `README.md`.
- Do not edit `spec.md`, `tasks/01-registry-listing-and-readme.md`, or `docs/RELEASING.md` for
  this.

**Verify:** Read `README.md` from “Install” through “Prerequisites”: the section flows from the
update sentence straight into Paseo’s existing controls, with no reference to directory installs.
Documentation-only task; no application checks.

**Commit:** `docs: drop the directory-switch note from the README (#56)`
