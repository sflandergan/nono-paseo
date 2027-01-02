# Task 04: State the missing-pack refusal once in the feature docs

**Objective:** The feature map states the refusal once, under "Failures", and the index does not
repeat it.

**Depends on:** None

**Files:**
- Modify: `docs/features/index.md` — one-sentence summary of each feature
- Modify: `docs/features/profile-application.md` — feature map for profile application

**Declarations:** None

**Flow:**

1. `index.md`: end the profile application entry after "requested directory", without the
   missing-pack clause.
2. `profile-application.md`, "Profile": the pack entry says only that the official OpenCode pack is
   always checked, because both profiles need it.
3. "Failures": say that the opening is refused when nono is missing, or when the official OpenCode
   pack is missing, unusable, or cannot be checked.
4. "Main Packages and Entry Points": `opencode-pack.ts` checks the official OpenCode pack.
5. "Non-obvious Decisions": the ADR 0013 entry says only that the plugin never pulls the official
   OpenCode pack, because pulling can run pack hooks and change OpenCode configuration.

**Test scenarios:** None

**Constraints:**
- Leave the other entries unchanged.

**Verify:** `grep -n "refuse" docs/features/index.md` returns no matches, and in
`docs/features/profile-application.md` only "Failures" says that a missing pack refuses the opening

**Commit:** `docs: state the missing-pack refusal once in the feature docs (#75)`
