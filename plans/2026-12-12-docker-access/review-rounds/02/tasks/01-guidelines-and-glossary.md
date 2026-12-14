# 01 — Guidelines and glossary

**Objective:** File organisation is a coding guideline with a changed-code audit item, and the glossary defines the Docker route policy, Docker field policy and request field.

**Branch:** `feature/14-docker-access`.

**Findings:** F5, F6 (guideline half); feedback T4906461360, T4906477081, T4906487213.

**Dependencies:** none. Documentation only; no application check is needed.

**Files:**
- Modify: `docs/CODING_GUIDELINES.md`
- Modify: `docs/contexts/runtime-security/CONTEXT.md`

## Steps

- [x] **Step 1: Read both files in full.** Keep their existing wording and structure; add only what
  is below. Do not touch `.agents/skills/` or `docs/agents/`.

- [x] **Step 2: Add the "File organisation" section to `docs/CODING_GUIDELINES.md`** between
  "Domain language and structure" and "Errors and documentation", with exactly these rules:

  ```markdown
  ## File organisation

  - **One concern per file.** A file owns one concept and its name says what it contains. Do not
    park unrelated helpers in a file because it is nearby.
  - **A header comment states the file's purpose** in one or two sentences, in the first comment
    after the imports.
  - **Order within a file, top to bottom:** imports; exported types and interfaces (the contract);
    constants and data tables; exported functions, entry points first; private helpers.
  - **Callers go above callees.** A private helper sits after the first function that uses it, so a
    reader can stop after the exported section and understand the file.
  - **Do not interleave** exported and private declarations, or two concerns, in one section.
  - **Shared helpers live in a leaf module** that no feature module imports from a sibling. Do not
    copy a helper into a second file.
  - **Dependencies point one way:** value objects, then leaf modules, then feature modules, then the
    entrypoint. No module imports the module that composes it, even for types.
  - **Never mutate an argument.** Return a new value. A function whose name reads like a query must
    not change its input.
  ```

  Adjust only if a sentence contradicts an existing rule (then report the conflict, do not guess).

- [x] **Step 3: Extend "Changed-code audit"** in the same file with this bullet after the two
  existing ones, and change "Enumerate every changed item before handoff:" to keep working with
  three bullets:

  ```markdown
  - each changed TypeScript file: its stated purpose, whether its sections follow the file
    organisation order, and a split-or-justify note when it exceeds about 250 lines.
  ```

- [x] **Step 4: Add three terms to `docs/contexts/runtime-security/CONTEXT.md`** after "Docker policy
  decision", in the same style (bold term, definition, `_Avoid_` line):

  ```markdown
  **Docker route policy**:
  The rules for one Docker API route: which requests it governs, which request fields it accepts,
  how it decides, and what happens to the daemon's reply.
  _Avoid_: Rule, handler

  **Docker field policy**:
  The part of a Docker route policy that governs one request field: which Docker objects its value
  names, whether the agent may use them, and the value the daemon receives.
  _Avoid_: Field rule, check

  **Request field**:
  A named value in a Docker request: a URL query parameter or a JSON body field.
  ```

- [x] **Step 5: Verify.** `git diff --stat` shows only the two files. Read the diffs; no rule
  duplicates or contradicts another. No application checks (documentation only).

- [x] **Step 6: Commit.**
  ```bash
  git add docs/CODING_GUIDELINES.md docs/contexts/runtime-security/CONTEXT.md
  git commit -m "docs: add file organisation guideline and Docker route policy terms"
  ```
