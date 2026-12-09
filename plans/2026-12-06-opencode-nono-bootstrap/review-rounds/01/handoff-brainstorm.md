# Handoff: F02 design reconciliation (brainstorm)

## Task

Reconcile the design for review-round finding **F02**: decide how a real Paseo/OpenCode launch
should behave when the Paseo daemon home is an ordinary, otherwise-ungranted directory. Produce an
approved spec/design decision, and identify the follow-up task needed to implement it.

This is a **design/reconciliation task, not an implementation task**. Do not change code,
permissions, or dependencies in this session. The approved plan explicitly routes F02 to
`/brainstorm`; no policy workaround is authorized without the decision you produce.

## Context

Repository: `nono-paseo`, branch `feature/opencode-nono-bootstrap`. A server-only Paseo plugin
applies nono's official OpenCode profile to built-in OpenCode launches through `agent.open.before`.
Paseo owns the dedicated OpenCode server and lifecycle; nono owns enforcement. V1 explicitly does
**not** install software, grant the whole workspace, or protect credentials.

Review round 01 planned four fix tasks. Tasks 01–02 are committed and accepted. Task 03 ran the
real Docker integration suite with the daemon home moved out of `/tmp` and returned **BLOCKED** on
F02. The implementer stopped rather than changing sandbox policy, and the maintainer chose
"reconcile design first" before continuing. Task 04 (documentation) has not started.

The core conflict: Paseo 0.18.2 hard-codes its generated OpenCode tool bridge under the daemon home
(`<PASEO_HOME>/runtime/opencode/…`), and OpenCode must read it at startup. The plugin grants the
workspace and `/tmp` plus the upstream pack grants; an ordinary `~/.paseo` daemon home is in none of
them. So a default installation cannot complete a sandboxed OpenCode turn.

## Relevant files

- `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/plan.md` — F02 (lines 47–57), D01/R28 (93–99), verification baseline (112–120), and requirement reconciliation.
- `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/tasks/03-verify-normal-daemon-home.md` — the exact F02 acceptance criteria and the "stop for design reconciliation" instruction.
- `plans/2026-12-06-opencode-nono-bootstrap/review-rounds/01/evidence.md` — actual blocked-run result: paths, effective grants, exact error, versions, and baseline comparison.
- `plans/2026-12-06-opencode-nono-bootstrap/spec.md` — trust boundary/exclusions (159–177), non-goals (17–29), testing expectations (250–320).
- `src/runtime-security/profile-application/apply-profile.ts` and `nono.ts` — current launch vector: `<absolute-nono> run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT --allow /tmp --`.
- `test/integration/profile-application.test.ts` — current **uncommitted** Task 03 diff: `DAEMON_HOME=/home/paseo/.paseo`, config/env/`--home`/logs/cleanup, bridge inspection, and all retained scenarios.
- `/private/tmp/nono-invest/out/bridge.js`, `runtime.js`, `paseo-home.js` — daemon sources extracted byte-identically from the installed `Paseo.app` asar: `materializeOpenCodeV2Plugin` writes the bridge; `decorateOpenCodeV2Env` injects it into `OPENCODE_CONFIG_CONTENT`; `V2Runtime.start` spawns `opencode serve` with that env. This is a throwaway investigation path and may not persist; re-extract from `/Applications/Paseo.app/Contents/Resources/app.asar` if absent.
- `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, `AGENTS.md` — coding, verification, and git/branch rules.

## Current state

- HEAD `e5ae696` (`refactor: carry validated directories through profile application`), on top of `7fe8eb7` and `ea936ce`. Working tree has uncommitted Task 03 diff, uncommitted controller checkbox edits in Task 01/02 files, and pre-existing untracked `plans/2026-12-06-opencode-nono-bootstrap/progress.md` (do not touch).
- `pnpm run typecheck`, `pnpm test` (34 pass), `pnpm run build`, and the earlier `pnpm test:integration` (8 pass) were clean on the committed state. After the Task 03 layout change, `pnpm test:integration` exits 1 at the ordinary-layout acceptance.
- Plugin install/reload/`ls` all exit 0 inside the disposable daemon: exact `nono-paseo` plugin reaches `status: "running", enabled: true`. This is not enforcement or bridge proof.
- First real `agent.create` fails: sandboxed OpenCode logs `EACCES: permission denied, open '/home/paseo/.paseo/runtime/opencode/paseo-v2-…/package.json'`, followed by "did not activate within 30000ms".
- Trusted probe with the exact launch vector: reading `/tmp/paseo-home/...` exits 0; reading `/home/paseo/.paseo/...` exits 1 (`Permission denied`). Effective pack grants include `$HOME/.config/opencode`, `$HOME/.cache/opencode`, `$HOME/.local/share/opencode`, `$HOME/.claude`, `$HOME/.codex`, `$HOME/.npm` and group expansions, but no `$HOME/.paseo`.
- Baseline with the pre-existing `/tmp/paseo-home` workaround passes 9/9 subtests and shows `paseo_*` bridge tools registered — but that layout is explicitly not ordinary-install acceptance.
- Timeline producer was verified: shell tool `name: "shell"`, `metadata.exit` populated, `detail.exitCode` null; no producer bug found. Provider normalization and PID identity confirmed in the baseline run.
- Docker-on-macOS (`7.0.14-linuxkit`) only; native macOS verification is not established.

## What was tried

- **Ordinary `/home/paseo/.paseo` layout with real Paseo/nono/OpenCode** — plugin reached `running`, but the sandboxed server could not open the generated v2 bridge `package.json`. No policy change was made; outcome reported BLOCKED.
- **Baseline `/tmp/paseo-home` instrumented run** — passed, confirming bridge functionality and all lifecycle/enforcement scenarios only for the workaround layout.
- **Direct nono policy probe** — confirmed the denial is caused by the effective pack policy, not Docker mounts or Unix ownership.
- **Not tried (unauthorized):** whole-daemon-home grant, narrow read grant, relocating generated assets, changing supported setup, unsandboxed substitute, or reverting to `/tmp` to obtain a green result.

## Decisions

- Tasks 01 and 02 were accepted with their focused commits; Task 03 is not accepted and its changes are intentionally uncommitted.
- The maintainer chose to reconcile the design first. Implementation is paused; Task 04 is not started.
- `/brainstorm` was not available in the implementing session, so this handoff was written instead of launching that skill.
- R28 (whether the plugin should handle a missing pack / installation responsibility) is a separate, intentionally open design item. Do not silently resolve it inside F02 unless the maintainer explicitly merges them.

## Acceptance criteria

- [ ] Decide the supported daemon-home/bridge arrangement and state the rationale.
- [ ] State exactly which paths, if any, would be granted and why — narrow generated-asset read grant, a changed supported setup, or an upstream relocation.
- [ ] Confirm the decision does not contradict spec non-goals (no automatic installation/updates, no whole-workspace containment, no credential protection in v1).
- [ ] Identify whether an approved spec change and a new scoped implementation task are required before any code.
- [ ] If the `/tmp` daemon home is adopted as the supported setup, say so explicitly and preserve that it is a limitation, not native-install compatibility.
- [ ] Preserve R28 as a separate decision unless explicitly merged.

## Constraints

- Do not implement, edit production source/permissions, add downloads to launch handling, or change dependencies in this session.
- Do not move the daemon back under `/tmp`, grant the whole daemon home, suppress the bridge failure, or treat `running` status as resolution.
- Documentation must not claim a working normal installation while F02 is unresolved.
- No GitHub replies or thread resolutions without separate approval; no raw push or PR creation.
- Leave the uncommitted Task 03 diff, controller checkbox edits, and untracked `progress.md` untouched unless a later authorized task owns them.
- Verification baseline for any later code: `pnpm run typecheck`, `pnpm test`, `pnpm run build`, `pnpm test:integration`, plus container-targeted plugin reload/`ls` and a real sandboxed turn — disposable daemon only.
