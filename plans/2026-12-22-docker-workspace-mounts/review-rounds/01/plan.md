# Review Round 01: Docker Workspace Mounts

> **For implementation agents:** Execute the files under `tasks/` in order.

**Goal:** Fix the approved findings of the first code review of PR #45 (issue #24).

**Architecture:** The mount design of ADR 0008 does not change. One module owns the format of the agent's saved file, one module in the Docker daemon proxy parses replies, and one function decides whether the workspace directory may be opened.

**Tech Stack:** TypeScript on Node 26 (`node --test`), pnpm, Prettier.

## Review context

- Reviewed: PR #45, `main` `7eaf758` to `12cd2e5`, no uncommitted changes.
- Authorities: [spec.md](../../spec.md), [plan.md](../../plan.md), [ADR 0008](../../../../docs/adr/0008-docker-workspace-mounts-through-volume-subpaths.md), `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`.
- The PR's inline comments were written against `9d6071a`; each was checked against `12cd2e5`.

## Fix strategy

Shared helpers come first because later tasks import them. Only F1 changes behaviour (refusal messages); F2 to F6 correct docs and tests, and the rest are refactorings that keep behaviour.

## Operator decisions

- A changed workspace path stays refused, with an accurate message. The volume is not recreated.
- One module owns the saved file's format. Parsers of single IDs and names stay with their types, because Docker requests and replies use them too.
- `DockerDaemonAnswer` keeps `reachable` and `status`. Named helpers replace status numbers in the code this PR adds; older callers follow in [#47](https://github.com/sflandergan/nono-paseo/issues/47).

## Verification baseline

After every code task: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`; all exit 0. Before handoff also `pnpm build && pnpm test:integration`, and the changed-code audit from `docs/CODING_GUIDELINES.md`. No results were recorded for `12cd2e5`, so run the baseline once before task 1 and report failures that already exist.

## Tasks

| # | Objective | Primary files | Verification | File |
|---|---|---|---|---|
| 1 Shared value helpers | One JSON object check, a typed nono executable, clear parameter names | `json-object.ts`, `nono-command.ts`, `file-path.ts` | baseline | [tasks/01-shared-value-helpers.md](tasks/01-shared-value-helpers.md) |
| 2 Saved agent file | One module owns the saved file's format | `saved-agent-docker-objects.ts` | baseline | [tasks/02-saved-agent-file.md](tasks/02-saved-agent-file.md) |
| 3 Workspace directory check | One check that returns an accurate refusal reason | `workspace-directory-check.ts`, `docker-workspace-mount-requests.ts` | baseline | [tasks/03-workspace-directory-check.md](tasks/03-workspace-directory-check.md) |
| 4 Mount permission | Clear names, a separate reset, no unused snapshot field | `docker-access.ts`, `mount-permission-check.ts` | baseline | [tasks/04-mount-permission.md](tasks/04-mount-permission.md) |
| 5 Daemon answer helpers | Named checks instead of status numbers | `docker-daemon-answer.ts` | baseline | [tasks/05-daemon-answer-helpers.md](tasks/05-daemon-answer-helpers.md) |
| 6 Daemon reply body | Parse each relayed reply once, in the proxy | `daemon-reply-body.ts`, both relays | baseline | [tasks/06-daemon-reply-body.md](tasks/06-daemon-reply-body.md) |
| 7 Documentation | Correct stale, duplicated, and too broad text | `docs/TESTING.md`, `docs/ARCHITECTURE.md`, `README.md` | read the diff | [tasks/07-documentation.md](tasks/07-documentation.md) |

## Findings

| Finding | Severity | Summary | Source | Task |
|---|---|---|---|---|
| F1 | medium | A changed workspace path is refused with a wrong explanation | review | 3 |
| F2 | low | `docs/TESTING.md` describes a removed fixture | review | 7 |
| F3 | low | `docs/ARCHITECTURE.md` repeats ADR 0008 | 5024618217 | 7 |
| F4 | low | README says no container gets `MKNOD` | review | 7 |
| F5 | low | The relabel test does not check that the option is dropped | review | 3 |
| F6 | low | A test asserts a logger call | 5017572233 | 4 |
| F7 | low | `saveAgentFile` also resets the permission | 5024989630 | 4 |
| F8 | low | `"kind" in resolved` hides a refusal | 5025014050 | 3 |
| F9 | low | `readDaemonSelinux` does not name its question | 5025047439 | 5 |
| F10 | low | `denied` should be `deniedPath` | 5025058205 | 4 |
| F11 | low | Path parsers name their input `value` | 5025350376 | 1 |
| F12 | low | `nonoCommand` is the launch wrap | 5025365640 | 4 |
| F13 | low | A message builder is exported beside its check | 5025406391 | 3 |
| F14 | low | A misplaced comment on `realPath` | 5025418603 | 3 |
| F15 | low | `candidate` does not name the saved state | 5024931168 | 2 |
| F16 | low | `isRecord` copies `isJsonObject` | review | 1 |
| F17 | low | The nono executable is a plain string | 5017517630 | 1 |
| F18 | low | The snapshot's `dockerWorkspaceVolume` is unused | review | 4 |
| F19 | low | The saved file's format is spread over three files | conversation comment 7972075729 | 2 |
| F20 | low | Docker replies are parsed more than once | conversation comment 7972075729 | 6 |
| F21 | low | Status numbers are compared inline | 5025101255 | 5 |

## No task in this round

| Item | Reason |
|---|---|
| 5017332682, 5017461250, 5017545218, 5017557690 | The launch terms were already removed from code and docs. |
| 5017360997, 5017374753, 5017387025, 5017396948, 5017624006, 5017664656, 5017670147 | The names were already removed or replaced. `unknown` stays, because the guidelines require it for untrusted input. |
| 5017531715 | nono's access level is already returned. |
| 5017538611, 5017702896 | The paths already have path types. |
| 5017603001 | The operator confirmed that the fake daemon may answer from its own memory. |
| Status helpers in older callers | Deferred to [#47](https://github.com/sflandergan/nono-paseo/issues/47). |
| Skipped CI, missing Linux and macOS results, changed-code audit | Evidence gaps, not defects. Close them at handoff. |
| PR title and description | They still announce a specification without code. Update them when the branch is published. |
