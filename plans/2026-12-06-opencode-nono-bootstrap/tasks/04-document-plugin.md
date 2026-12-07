# Task 04: Document installation and the security boundary

**Objective:** Describe the implemented OpenCode plugin, installation procedure, tested compatibility, enforcement limits, and verification gates.

**Dependencies:** Tasks 01–03. Read `../spec.md`, the implementation, and the final integration results before writing.

## Files

- Rewrite `docs/ARCHITECTURE.md`.
- Rewrite `README.md`.
- Update `docs/TESTING.md`.

## Steps

- [ ] Write architecture as a description of the implemented design: Runtime Security context; Paseo, nono, and plugin responsibilities; profile application and workspace scope; the dedicated OpenCode server; trusted host execution versus sandboxed descendants; and `src/` versus the generated installable artifact. Replace setup-stage instructions and keep the status factual.
- [ ] Lead README with the OpenCode-only release and tested versions. Explain user-installed nono, OpenCode, and the official pack; daemon PATH discovery; pack installation/preparation trust and global plugin/skill wiring; building `dist/`; `paseo plugin install ./dist`; enable/disable; and reopen behavior. Document exact commands verified during Task 03 rather than copying untested setup snippets.
- [ ] Explain effective filesystem access: workspace and `/tmp` plus inherited upstream pack grants, shared temporary storage, and credentials reachable through those grants/environment. State that Paseo-native host tools and trusted pack preparation remain outside the OpenCode process sandbox. An absent, disabled, or failed-to-load plugin supplies no enforcement hook, and `running` alone is not proof of enforcement.
- [ ] Document `pnpm run typecheck`, `pnpm test`, `pnpm run build`, and `pnpm test:integration`. Explain that Testcontainers runs real Paseo/OpenCode in Docker, requires Linux kernel enforcement, and reports missing capabilities as unavailable/failing. State the actual native macOS verification status from implementation evidence; Docker-on-macOS is not proof of a native macOS turn. Do not add a separate transport test or existing-daemon smoke gate.
- [ ] Update `docs/TESTING.md` to describe the implemented unit-only `pnpm test` and separate `pnpm test:integration` suite. Record all four verification commands above and the container-targeted plugin reload/status and real sandboxed-turn acceptance. Replace setup-stage claims that no tests exist or integration testing is undesigned; document the implemented failure diagnostics and unavailable Docker/kernel behavior. Keep the guide consistent with Task 03's recorded results and README.
- [ ] Identify Codex, Claude Code, profile management, private per-agent temporary storage, host-tool containment, and credential protection as future work.
- [ ] Read all three complete files against the implementation and approved spec. Check consistent ownership, launch flow, compatibility, security boundaries, prerequisites, verification gates, and status. Remove obsolete instructions and unsupported claims. Carry Task 03 verification results into the handoff; do not label an unavailable check as passing.

## Verification

Full-content comparison of all three documents with the implementation, specification, and recorded integration evidence. Documentation-only changes require no application checks.

## Commit

Stage only `docs/ARCHITECTURE.md`, `README.md`, and `docs/TESTING.md` and commit: `docs: explain OpenCode setup and the profile enforcement boundary`.
