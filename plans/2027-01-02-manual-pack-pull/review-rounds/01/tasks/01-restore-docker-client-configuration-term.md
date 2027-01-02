# Task 01: Restore the Docker client configuration directory term

**Objective:** The nono-paseo ownership bullet names the "Docker client configuration directory"
again.

**Depends on:** None

**Files:**
- Modify: `docs/ARCHITECTURE.md` — owns the component ownership list

**Declarations:** None

**Flow:**

1. In the **nono-paseo** ownership bullet, change "preparing its Docker client directory" to
   "preparing its Docker client configuration directory" and rewrap the lines that follow.

**Test scenarios:** None

**Constraints:**
- Change no other wording in the bullet.

**Verify:** `git diff --word-diff docs/ARCHITECTURE.md` — the only word change is the added
"configuration"

**Commit:** `docs: restore the Docker client configuration directory term (#75)`
