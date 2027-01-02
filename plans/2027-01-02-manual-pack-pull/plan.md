# Require a Manual Pull of the Official OpenCode Pack Implementation Plan

**Goal:** The plugin never runs `nono pull`; a missing official OpenCode pack refuses the launch
with instructions for the manual pull instead of being installed automatically.

**Approach:** Replace `ensureOpenCodePack` with a single-inspection `checkOpenCodePack` that
throws the manual-pull message when the pack is missing, keeping every other check outcome and
message byte-identical. Rewrite the `missing-nono-pack` integration scenario to prove refusal,
then recovery after a manual pull in the container. Update user-facing and architecture docs to
describe a check instead of a pull, and set version 0.2.0.

**File tree:**

```text
src/runtime-security/profile-application/
├─ opencode-pack.ts (modified)
└─ prepare-opencode-profile.ts (modified)
test/runtime-security/profile-application/
├─ opencode-pack.test.ts (modified)
└─ prepare-opencode-profile.test.ts (modified)
test/integration/
├─ profile-application.test.ts (modified)
└─ scenarios/
   └─ missing-nono-pack.ts (modified)
docs/
├─ ARCHITECTURE.md (modified)
├─ RELEASING.md (modified)
└─ features/
   ├─ index.md (modified)
   └─ profile-application.md (modified)
package.json (modified)
OVERVIEW.md (modified)
README.md (modified)
```

**Call flow:**

```text
agent.open.before
└─► applyProfile
    └─► prepareOpenCodeProfile (modified)
        └─► checkOpenCodePack (modified) ─▷ [nono]
```

## Domain model

| Glossary term | Modules and types | Value objects |
|---|---|---|
| Official OpenCode pack | `OPENCODE_PACK` (`opencode-profile.ts`), `checkOpenCodePack` (`opencode-pack.ts`) | Reuses the existing `OPENCODE_PACK` constant |
| Official OpenCode profile | `OpenCodeProfile` (`opencode-profile.ts`), returned by `prepareOpenCodeProfile` | None |
| OpenCode Playwright profile | macOS branch of `prepareOpenCodeProfile` (unchanged modules) | None |
| Profile application | `applyProfile` → `prepareOpenCodeProfile` → `checkOpenCodePack` | Reuses `FilePath` (`file-path.ts`) |

Introduces no new value objects and no new glossary terms; "Official OpenCode pack" and
ADR 0013 already landed with the spec.

**Decisions beyond the spec:**

- `CheckOpenCodePackOptions` mirrors `checkOpenCodePack`, following the previous
  ensure/`Ensure…Options` pairing — the spec says the options type is renamed to match without
  spelling the new name.
- The integration scenario asserts the exact missing-pack message appears in the creation
  rejection and proves no server started by finding no server with the refused attempt's
  marker after waiting for no nono servers — the spec states the observable outcomes, not the
  assertion mechanics; the distinct marker makes the refusal unambiguous.
- Task 01 adds a unit test for an opening that is out of time — the spec keeps that behavior
  unchanged, and no existing test covers it.
- One unit test for an installed usable pack replaces two existing ones that assert the same
  single nono call.
- `docs/ARCHITECTURE.md` keeps a trust-boundary sentence, now about the user's manual pull and
  linking ADR 0013 — the spec asks only for a check instead of a pull.
- The `package.json` 0.2.0 bump lands in the documentation task — `docs/RELEASING.md` groups
  the version change with the `OVERVIEW.md`/README updates in one release step.

**Global constraints:**

- Missing-pack message verbatim: `The official OpenCode pack "nolabs-ai/opencode" is not
  installed. Run "nono pull nolabs-ai/opencode" on the Paseo daemon's host as the user that
  runs the daemon, then open the agent again. The pull can run pack hooks and change your
  OpenCode configuration.`
- One `nono profile show nolabs-ai/opencode --json` per check; the plugin never runs
  `nono pull` and never sets `NONO_AUTO_MIGRATE`. The result is not cached — no module-level
  shared promise or state survives between calls.
- The check stays on `nono profile show`, before any other nono command that uses the profile
  and before the macOS profile file is written, so a refused launch writes no file. No
  safeguard is added for the pack disappearing between the check and launch.
- Installed-but-unusable, unreadable, cancelled, and out-of-time outcomes keep today's
  messages and behavior; the 20-second check timeout and deadline handling are unchanged.
- All source changes stay in `src/runtime-security/profile-application/`; test and
  documentation changes are limited to the files named in the tasks.
- Post-merge rollout (tag `v0.2.0`, release, registry comment on getpaseo/plugins#8551) is
  the maintainer's work per `docs/RELEASING.md` and is out of scope for these tasks.

**Docs used:** `plans/2027-01-02-manual-pack-pull/spec.md`, `docs/ARCHITECTURE.md`,
`CONTEXT-MAP.md`, `docs/contexts/README.md`,
`docs/contexts/runtime-security/CONTEXT.md`, `docs/adr/index.md`,
`docs/adr/0013-manual-official-pack-pull.md`, `docs/features/index.md`,
`docs/features/profile-application.md`, `docs/LOGGING.md`, `docs/TESTING.md`,
`docs/CODING_GUIDELINES.md`, `docs/RELEASING.md`, `OVERVIEW.md`, `README.md`.

**Verification baseline:** `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`,
`pnpm build`, `pnpm test:integration` (build before integration, per `docs/TESTING.md`).

| Checkbox | Task | Objective | Link |
|---|---|---|---|
| ☐ | 01 Refuse a missing official OpenCode pack instead of pulling it | Replace the automatic pull with a single check that refuses a missing pack with the manual-pull message; unit tests prove refusal, single nono call, and no caching | [tasks/01-refuse-missing-official-opencode-pack.md](tasks/01-refuse-missing-official-opencode-pack.md) |
| ☐ | 02 Rewrite the missing-pack integration scenario for a manual pull | Scenario proves a missing pack refuses the opening with the message and starts no server, then a manual pull in the container lets the next opening run under nono | [tasks/02-rewrite-missing-pack-integration-scenario.md](tasks/02-rewrite-missing-pack-integration-scenario.md) |
| ☐ | 03 Document the manual official OpenCode pack pull | Docs describe a check instead of a pull and link ADR 0013; version set to 0.2.0 | [tasks/03-document-manual-pack-pull.md](tasks/03-document-manual-pack-pull.md) |
