# ADR 0001 — Automatically bootstrap the missing official OpenCode pack

Status: Accepted 2026-12-11 during this first feature PR. This amends the initial design for this
feature: the official pack was to be user-installed, and a missing pack would fail the launch.

## Context

The initial design made the official `nolabs-ai/opencode` pack a user-installed prerequisite. On a
missing pack the plugin ran `nono profile show`, refused the covered launch, and told the user to
run `nono pull nolabs-ai/opencode`. The maintainer requested automatic pulling because the
otherwise-working plugin still required that manual setup step.

`nono pull` is a trusted host operation. It fetches a signed pack and can run pack hooks and add
OpenCode plugin/skill wiring in user configuration. Automating it changes who initiates that setup
and when, and multiple simultaneous agent openings could otherwise start competing pulls. Paseo
also bounds a waiting hook to roughly 30 seconds.

## Decision

On the first covered `opencode` opening whose profile check reports a missing
`nolabs-ai/opencode` profile, the plugin runs one full `nono pull nolabs-ai/opencode` with the
canonical daemon `PATH` executable, rechecks the profile, and proceeds only when the recheck is
usable. Concurrent openings share that pull. An installed pack is never pulled or updated, and
nono or OpenCode installation remains the operator's responsibility. The whole prerequisite check
is bounded by the hook budget and honors the opening's abort signal. A failed pull or unusable
result fails closed with the nono diagnostic and a manual repair action.

## Consequences

- A fresh Paseo daemon can open a sandboxed OpenCode agent without a prior manual pack install.
- Enabling the plugin now authorizes pack hooks and the pack's OpenCode configuration wiring to run
  automatically on first use. Setup documentation states this trust explicitly.
- Network or registry failure at first open fails the launch; retrying after repair repeats the
  inspection and can pull again while the pack remains missing.
- The plugin still does not install nono or OpenCode, update an installed pack, filter credentials,
  or widen the sandbox to recover from a bootstrap failure.
