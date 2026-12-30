# Task 01: Complete the release commands

**Objective:** A maintainer can stage the first version by hand and install a staged tarball using
only the commands in `docs/RELEASING.md`.

**Depends on:** None

**Files:**
- Modify: `docs/RELEASING.md` — macOS check and first-time npm setup

**Declarations:** None

**Flow:**

1. In release flow step 4, replace the bullet about installing the unpacked directory with the
   commands to unpack the downloaded tarball and install it in a separate Paseo home:

   ```sh
   mkdir <new-directory>
   tar -xzf <downloaded-tarball> -C <new-directory>
   paseo plugin install <new-directory>/package --home <absolute-paseo-home>
   ```

   Keep the instruction to complete one sandboxed OpenCode turn. It stays after the integrity
   comparison, so an unverified tarball is never installed.
2. In first-time npm setup, add the commands for staging by hand, run from the repository root:

   ```sh
   pnpm build
   npm stage publish ./dist
   ```

   State that the command must name `./dist`, because the root `package.json` is private. Keep the
   instruction to reject that staged version.

**Test scenarios:** None

**Constraints:**
- Change no other step, and keep the existing order of the sections.
- Use placeholders for the stage ID, tarball, and directories; do not guess the downloaded file name.

**Verify:** Read `docs/RELEASING.md` top to bottom: every action in step 4 and in the hand-staging
bullet has a command, apart from the comparison and the OpenCode turn. Documentation-only task; no
application checks.

**Commit:** `docs: complete the manual release commands (#56)`
