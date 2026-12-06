# nono-paseo

Integration of [nono](https://nono.sh/) agent runtime security into [Paseo](https://paseo.sh/).

## Status

Agent workflows are installed. The plugin itself is not implemented yet.

The [first feature specification](plans/2026-12-06-opencode-nono-bootstrap/spec.md) is ready:
OpenCode launches governed by the official nono pack, with Docker integration tests.

## Direction

This repository will become a TypeScript Paseo plugin that runs the Claude Code, OpenCode, and
Codex harnesses inside a nono sandbox. The sandbox locks each harness to its git worktree and a
dedicated temporary directory. A later phase will further restrict authentication with external
systems so credentials never reach the sandboxed process.

That is the longer-term isolation goal. The first feature retains the official OpenCode pack's
runtime grants and permits all of `/tmp`; private temporary storage, narrower policy, host-tool
containment, and credential protection are tracked as follow-ups.

## Issue tracking

GitHub: https://github.com/sflandergan/nono-paseo/issues
