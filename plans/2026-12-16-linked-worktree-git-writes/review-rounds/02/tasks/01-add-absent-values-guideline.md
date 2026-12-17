# Task 1 — Add the absent-values guideline

**Objective:** Document in `docs/CODING_GUIDELINES.md` when TypeScript code uses `null` and when it
uses `undefined`, so the convention the codebase already follows is written down.

**Findings:** F6 (linked to F3, PR thread 4959325201).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none. Documentation-only: no
verification commands are required.

## Files

- Modify: `docs/CODING_GUIDELINES.md`

## Context

The codebase already uses two meanings:

- `null` for "a lookup, parse, or discovery ran and found nothing usable":
  `docker-object-reference.ts` (`containerReference(...): ContainerReference | null`),
  `docker-api-version.ts`, `docker-daemon-socket.ts` (`available(): Promise<UnixSocketPath | null>`),
  and the lookup helpers in `git-directory.ts` (`readFirstLine`, `resolvePointedDirectory`).
- `undefined` for "a value was not supplied": optional properties and parameters, such as
  `BuildNonoLaunchCommandInput.gitDirectories?` and `dockerProxySocketPath?`.

`apply-profile.ts` already converts at the boundary for Docker
(`options.dockerDaemonProxySocket ?? undefined`). The guidelines say nothing about this, so
`git-directory.ts` drifted into returning `undefined` for "found nothing" (PR thread 4959325201).

## Steps

- [x] **Add the section.** In `docs/CODING_GUIDELINES.md`, insert this section immediately after
  the "Types and exports" section (before "Domain language and structure"), with a blank line
  before and after:

  ```markdown
  ## Absent values

  - `null` means a lookup, parse, or discovery ran and found nothing usable. Such functions return
    `T | null`.
  - `undefined` means a value was not supplied: optional properties and parameters (`x?: T`) and
    the result of optional chaining.
  - Convert explicitly where the two meet (`value ?? undefined`, `value ?? null`). Do not return
    `undefined` for "looked and found nothing", and do not use both for the same meaning in one
    flow.
  ```

- [x] **Check the file:** `git diff --stat` shows only `docs/CODING_GUIDELINES.md` changed, with
  the new section and nothing else.

- [x] **Commit:** `docs: define null and undefined for absent values (#3)` — only
  `docs/CODING_GUIDELINES.md`. No `Co-Authored-By` line.
