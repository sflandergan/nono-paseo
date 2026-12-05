# nono-paseo

Integration of [nono](https://nono.sh/) agent runtime security into [Paseo](https://paseo.sh/).

## Status

Agent workflows are installed. The plugin itself is not implemented yet.

## Direction

This repository will become a TypeScript Paseo plugin that runs the Claude Code, OpenCode, and
Codex harnesses inside a nono sandbox. The sandbox locks each harness to its git worktree and a
dedicated temporary directory. A later phase will further restrict authentication with external
systems so credentials never reach the sandboxed process.

## Issue tracking

GitHub: https://github.com/sflandergan/nono-paseo/issues
