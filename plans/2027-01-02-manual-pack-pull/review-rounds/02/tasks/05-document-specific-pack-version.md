# Task 05: Document pulling a specific pack version

**Objective:** The README tells users that they can install a specific version of the official
OpenCode pack.

**Depends on:** None

**Files:**
- Modify: `README.md` — host prerequisites

**Declarations:** None

**Flow:**

1. In the prerequisite for the official OpenCode pack, add that
   `nono pull nolabs-ai/opencode@<version>` installs a specific version, and that the plugin accepts
   any installed version whose profile is usable.

**Test scenarios:** None

**Constraints:**
- Do not name a recommended or minimum version, and do not claim what a later unversioned pull does
  to an installed version; neither is verified.
- Do not change `OVERVIEW.md` or the error messages.

**Verify:** `git diff README.md` shows only the addition to the pack prerequisite

**Commit:** `docs: mention pulling a specific pack version (#75)`
