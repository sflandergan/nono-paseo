# Task 03: Document the manual official OpenCode pack pull

**Objective:** User-facing and architecture documentation describe a check instead of an
automatic pull, with the pack as a prerequisite installed by the manual command; ADR links
point to ADR 0013; the version is set to 0.2.0.

**Depends on:** Task 01 (`checkOpenCodePack`)

**Files:**
- Modify: `OVERVIEW.md` — removes the automatic-pull section; the pack becomes a prerequisite
- Modify: `README.md` — the pack becomes a prerequisite; automatic-pull text and the ADR 0001
  link are removed
- Modify: `docs/ARCHITECTURE.md` — ownership and trust-boundary text describe a check, not a
  pull by the plugin
- Modify: `docs/features/profile-application.md` — feature map describes a check and links
  ADR 0013
- Modify: `docs/features/index.md` — capability summary no longer claims the plugin pulls
- Modify: `docs/RELEASING.md` — removes the reviewer-objects-to-automatic-pull entry
- Modify: `package.json` — version `0.1.0` → `0.2.0`

**Declarations:** None

**Test scenarios:** None

**Flow:**

1. `OVERVIEW.md`: delete the "Automatic pack pull" section. In Prerequisites, add the
   official OpenCode pack (`nolabs-ai/opencode`) installed with `nono pull
   nolabs-ai/opencode` on the Paseo daemon's host as the user that runs the daemon, with the
   note that the pull can run pack hooks and change the OpenCode configuration.
2. `README.md` (Prerequisites): replace the paragraphs saying the plugin runs `nono pull` on
   first launch with the pack as a prerequisite carrying the same command and hooks/
   configuration note; remove the ADR 0001 link; adjust the following sentence so a missing
   pack or failed check — not a failed pull or recheck — is what refuses the launch. No
   remaining text may claim the plugin pulls the pack.
3. `docs/ARCHITECTURE.md`: ownership bullet changes from "pulling the missing official pack
   once" to checking that the official OpenCode pack is installed; the process-boundary
   sentence about the automatic pack pull is rewritten to say that the user's manual pull of
   the official OpenCode pack is trusted host execution outside the sandbox, which can run pack
   hooks and change OpenCode configuration, and links ADR 0013
   (`adr/0013-manual-official-pack-pull.md`).
4. `docs/features/profile-application.md`: the "Official pack" bullet is relabelled "Official
   OpenCode pack" and states the pack is always checked and a missing pack
   refuses the opening; the Failures bullet drops "or pulled"; the entry-point descriptions say `prepare-opencode-profile.ts` checks the pack (not ensures)
   and `opencode-pack.ts` checks it and refuses when missing; the ADR 0001 decision entry is
   replaced by ADR 0013 (`../adr/0013-manual-official-pack-pull.md`) summarising the manual
   pull decision.
5. `docs/features/index.md`: the profile-application summary no longer says the plugin
   bootstraps the pack with `nono pull` when missing; it states a missing official OpenCode
   pack refuses the opening, naming the manual pull command.
6. `docs/RELEASING.md`: remove the "registry reviewer objects to the automatic pack pull"
   bullet entirely.
7. `package.json`: set `"version"` to `0.2.0`. ADR 0013 and the "Official OpenCode pack"
   glossary term already landed with the spec — verify they are present and leave them, and
   `docs/adr/index.md`, unchanged.

**Constraints:**
- No remaining automatic-pull claims or ADR 0001 links in the touched files.
- Write "official OpenCode pack" instead of "official pack" in the text this task rewrites
  (`docs/contexts/runtime-security/CONTEXT.md`).
- Documentation and the version field only — no `src/` or `test/` changes in this task.
- Post-merge release steps (tag, staged release, registry comment) stay out of scope.

**Verify:** `pnpm build` succeeds and the generated `dist/package.json` reports version
0.2.0; `grep -niE '0001|automatic (pack )?pull|bootstrap|recheck|pulled once|pulling the|and pulls|or pulled|failed pull|plugin runs' OVERVIEW.md README.md docs/ARCHITECTURE.md docs/features/profile-application.md docs/features/index.md docs/RELEASING.md` returns no matches

**Commit:** `docs: require a manual official OpenCode pack pull (#75)`
