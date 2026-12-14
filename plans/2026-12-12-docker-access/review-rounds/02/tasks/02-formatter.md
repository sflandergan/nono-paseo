# 02 — Formatter

**Objective:** Prettier owns TypeScript layout in `src` and `test`, and `pnpm run format:check` is part of the verification gate.

**Branch:** `feature/14-docker-access`.

**Findings:** F6 (layout half); feedback T4906477081 ("formatting is clumsy"); operator decision D4.

**Dependencies:** task 01.

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`
- Create: `.prettierrc.json`, `.prettierignore`
- Modify: `docs/TESTING.md` (gate list), `docs/CODING_GUIDELINES.md` (one sentence), `AGENTS.md` (the "Verification Baseline" line; `CLAUDE.md` is a symlink to it — edit `AGENTS.md` only)

## Steps

- [x] **Step 1: Install.** `pnpm add --save-dev --save-exact prettier`. Keep the repo's convention of
  exact versions in `package.json`.

- [x] **Step 2: Create `.prettierrc.json`:**
  ```json
  { "printWidth": 100 }
  ```
  Defaults stay otherwise (double quotes, semicolons, trailing commas "all"), which match the
  existing code.

- [x] **Step 3: Create `.prettierignore`:**
  ```text
  dist
  node_modules
  plans
  docs
  *.md
  pnpm-lock.yaml
  ```

- [x] **Step 4: Add scripts** to `package.json`:
  ```json
  "format": "prettier --write \"src/**/*.ts\" \"test/**/*.ts\"",
  "format:check": "prettier --check \"src/**/*.ts\" \"test/**/*.ts\""
  ```

- [x] **Step 5: Check that Prettier parses the code base.** Run
  `pnpm exec prettier --check "src/**/*.ts" "test/**/*.ts"`. It will report many files as
  unformatted; that is expected and is fixed in task 09. It must not report a **syntax error** in
  any file. If it does, stop and report the file and message; do not change source.

- [x] **Step 6: Gate documentation.**
  - `docs/TESTING.md`: in "Gate", insert `pnpm run format:check` after `pnpm test` and renumber the
    following steps. Do **not** edit the "Where tests live" list.
  - `docs/CODING_GUIDELINES.md`: add to "Package commands": "Prettier owns layout; run
    `pnpm run format` before handoff. Do not hand-wrap or compress code to satisfy a style."
  - `AGENTS.md`, "Verification Baseline": add `pnpm run format:check` to the code-change command
    list.

  Because the repository is not yet formatted, `format:check` fails until task 09; record that in
  the commit body so later tasks format **only the files they create or change**
  (`pnpm exec prettier --write <files>`).

- [x] **Step 7: Verify.** `pnpm run typecheck` and `pnpm test` exit 0 (nothing in source changed).
  `pnpm exec prettier --check .prettierrc.json package.json` is not run (JSON is out of scope).

- [x] **Step 8: Commit.**
  ```bash
  git add package.json pnpm-lock.yaml .prettierrc.json .prettierignore docs/TESTING.md docs/CODING_GUIDELINES.md AGENTS.md
  git commit -m "chore: add Prettier and a format check to the gate"
  ```
