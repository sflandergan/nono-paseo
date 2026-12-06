# Architecture

## Status

The plugin is not implemented. The first design is specified in
[First nono-governed OpenCode plugin](../plans/2026-12-06-opencode-nono-bootstrap/spec.md),
approved for publication on 2026-12-06.

## Boundaries

- Start with one provisional [Runtime Security](contexts/runtime-security/CONTEXT.md) context.
  Implement profile application first; do not scaffold speculative future feature modules.
- Keep Paseo lifecycle integration separate from nono prerequisite checks and invocation.
  Paseo owns agent lifecycle; nono owns profile resolution and enforcement.
- Produce one server-only plugin package using the supported launch-wrap hook and the official
  OpenCode pack, not a replacement provider or local policy engine.
- Keep production source in `src/` and matching-package tests in `test/`. Build a separate,
  generated Paseo-compatible `dist/` artifact containing runtime content only; integration
  tests install that artifact.
- Use Docker for integration testing. A sandboxed OpenCode process tree is not whole-workspace
  containment: Paseo host-executed tools remain outside this first feature.

Feature areas and distributable packages are not necessarily bounded contexts. Revisit context
boundaries as profile management, resource-isolation controls, and credential protection are
designed.
