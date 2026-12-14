# 09 — Reformat, full gate and audit

**Objective:** Every TypeScript file under `src` and `test` is formatted, the full verification gate passes, and the changed-code audit for the whole round is recorded.

**Branch:** `feature/14-docker-access`.

**Findings:** F3, F6, F7 (audit), formatter decision D4.

**Dependencies:** tasks 01–08.

**Files:** every `src/**/*.ts` and `test/**/*.ts` that Prettier changes; `.git-blame-ignore-revs` (new).

## Steps

- [x] **Step 1: Reformat.** Run `pnpm run format`. Review `git diff --stat`: only whitespace, line
  wrapping and trailing-comma changes are expected. Run `pnpm run typecheck` and `pnpm test` before
  committing; both must exit 0. If a file changes meaning (it must not), stop and report it.

- [x] **Step 2: Commit the formatting on its own.**
  ```bash
  git add -A src test
  git commit -m "chore: format TypeScript with Prettier"
  ```
  Then record the commit in `.git-blame-ignore-revs` so blame skips it:
  ```bash
  printf '# Prettier formatting\n%s\n' "$(git rev-parse HEAD)" > .git-blame-ignore-revs
  git add .git-blame-ignore-revs
  git commit -m "chore: ignore the formatting commit in git blame"
  ```

- [x] **Step 3: Full gate**, in order, each must exit 0:
  `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration`.
  Report each command with its exit code. A command that cannot run (Docker, kernel enforcement,
  artifact) is reported as unavailable with the exact command and exit code; it is not a pass.

- [x] **Step 4: Round audit** (report in the task report; fix what fails and re-run Step 3):
  - **Declarations:** list every exported declaration created or changed in this round under
    `src/runtime-security/docker-access/` with its path and line, and the correction made or a
    concrete exception.
  - **Function size:** list every function-like body over 40 physical lines in the same files with
    its path and line, with the correction or a concrete sequential/declarative reason. Field
    policy tables are data, not functions.
  - **Files:** for every file under `request-policy/` state its purpose (the header) and whether its
    sections follow the guideline order; flag any file over about 250 lines.
  - **Dependencies:** no import cycle and no route-policy module importing another; confirm with
    `grep -rn "^import" src/runtime-security/docker-access/request-policy` read against the rules
    in `plan.md` ("Dependency rules"). Nothing under `src` other than the proxy and tests imports
    `docker-request-policy.ts`.
  - **Immutability:** no function assigns into a parameter or a value reached through one
    (`grep -rnE "\[[^]]+\]\s*=[^=]" src/runtime-security/docker-access/request-policy` and a
    read-through of every hit).
  - **Names:** `grep -rnE "FieldRule|AllowedField|ReferenceSet|RouteKind|RouteRule|DockerRequestReading|AgentDockerObjectsView|ReadableAgentDockerObjects|decideDaemonInfo|unreviewedParameter|containerOfExec|Context\b" src test`
    prints nothing except `DaemonResponseContext`; every glossary term used in code matches
    `docs/contexts/runtime-security/CONTEXT.md`.
  - **Stale documentation:** list (do not edit) every doc that still names a deleted file —
    `docs/features/docker-access.md`, `docs/ARCHITECTURE.md`, and the ADR if applicable
    (`grep -rn "docker-routes\|docker-response-handling\|allowed-fields\|policy/containers" docs`).
    They belong to the separate documentation task (the ten open documentation threads).

- [x] **Step 5: Commit any audit fix** with a message that states the fix, one commit per logical
  change. If nothing changed, no commit.
