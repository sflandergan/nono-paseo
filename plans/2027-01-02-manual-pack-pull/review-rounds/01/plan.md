# Require a Manual Pull of the Official OpenCode Pack: Review-Fix Round 01

**Review context:** PR #76, `04a52ac` (base, `origin/main`) to `ac46b9f` (head), without local
changes. The PR had no conversation comments or unresolved inline threads.

## Approved findings

- **F1 (low):** `docs/ARCHITECTURE.md:23-24` lost the word "configuration" from "Docker client
  configuration directory", a glossary term, while the paragraph was rewrapped.
- **F2 (low):** `test/integration/scenarios/missing-nono-pack.ts` says "official pack" in text and
  function names; the glossary lists that term under _Avoid_ for the official OpenCode pack.
- **F3 (low):** the unit test for a failing nono profile check asserts only text that the
  missing-pack message also contains, so reporting the failure as a missing pack would pass.
- **F4 (operator decision, raised as O2):** `src/index.server.ts:32-33` opens Docker access before
  the pack check in `applyProfile`, so a refused opening leaves a listening Docker daemon proxy and
  the agent's Docker files behind. The pack check must run first; Docker access still opens before
  nono launches the agent.

## Fix strategy

Tasks 01 to 03 are independent wording and assertion fixes. Task 04 changes the opening order: the
entrypoint prepares the profile, then opens Docker access, then builds the launch. It extends the
spec's source scope to `src/index.server.ts`, as the operator decided in this review. Tasks 01 and
04 both edit `docs/ARCHITECTURE.md`, in different sections.

**Verification baseline:** `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
`pnpm build`, `pnpm test:integration`. The integration suite has not yet run for this PR: Docker was
unavailable to the implementer, and CI skips draft PRs. Run it before the merge, and report it as
unavailable with the command and exit code if it cannot run.

## Tasks

| Checkbox | Task | Objective | Link |
|---|---|---|---|
| ☑ | 01 Restore the Docker client configuration directory term | The architecture doc uses the glossary term again | [tasks/01-restore-docker-client-configuration-term.md](tasks/01-restore-docker-client-configuration-term.md) |
| ☑ | 02 Name the official OpenCode pack in the integration scenario | The scenario's text and helpers use the glossary term | [tasks/02-name-official-opencode-pack-in-scenario.md](tasks/02-name-official-opencode-pack-in-scenario.md) |
| ☑ | 03 Distinguish a failed check from a missing pack | The unit test fails when a failed check is reported as a missing pack | [tasks/03-distinguish-failed-check-from-missing-pack.md](tasks/03-distinguish-failed-check-from-missing-pack.md) |
| ☑ | 04 Check the official OpenCode pack before opening Docker access | A refused opening creates no Docker state | [tasks/04-check-pack-before-docker-access.md](tasks/04-check-pack-before-docker-access.md) |

## Finding mapping

| Finding | Resolution |
|---|---|
| F1 | Task 01 |
| F2 | Task 02 |
| F3 | Task 03 |
| O1: repeated `profile show` and pull calls in `missing-nono-pack.ts` | Not in this round: optional simplification outside the approved fix set |
| F4 (raised as O2) | Task 04 |
