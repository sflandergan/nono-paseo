# AGENTS.md

This file is the minimal entry point for AI agents working in this repository. Keep it short because AI agents load it for every session.

## Project Context

nono-paseo is a TypeScript Paseo plugin that integrates nono agent runtime security into Paseo.
The implemented feature runs Paseo's built-in OpenCode agents under the official nono OpenCode pack,
scoped to each agent's workspace or requested directory. Codex, Claude Code, private per-agent
temporary storage, narrower upstream policy, host-tool containment, and credential protection remain
future work. The plugin is implemented and its ordinary-layout acceptance passed in a disposable
Docker-on-macOS Linux container; native macOS behavior is unverified, and automatic installation or
updates of prerequisites remain unresolved.

## Always Follow

- Work on a scoped branch, never directly on `main`.
- Do not revert, overwrite, or clean up changes you did not make unless the user explicitly asks.
- Prefer the smallest correct change over broad refactors.
- Prefer `git rm` over raw `rm` for tracked files.
- Workers edit only the files their task or role assigns; controllers own dispatch and acceptance.
- Do not modify installed/upstream skills under `.agents/skills/`; change workflow guidance only in the corresponding role documents under `docs/agents/`.
- When a skill or role document tells you to dispatch the Explore subagent, treat that as the user's explicit request to use it.
- Throwaway work goes below `${TMPDIR:-/tmp}/nono-paseo/`; create it with `mkdir -p -m 700` and clean up after use.

## Git Conventions

- Branches use `feature/`, `fix/`, or `chore/` prefixes with short kebab-case descriptions.
- Commits are concise, imperative, and focused on why.
- Keep commits scoped to one logical change.
- Do not add `Co-Authored-By` lines.

## Issue Tracking

Issues are tracked on GitHub at https://github.com/sflandergan/nono-paseo/issues.
Read an issue with `gh issue view <number>` and list open work with `gh issue list`.
Reference issue numbers in branch names and commit messages where relevant.

## Verification Baseline

Code changes require `pnpm run typecheck` and `pnpm test`. Once the plugin exists, also run
`paseo plugin reload nono-paseo` and `paseo plugin ls` and require the exact plugin to reach `running`.
Changes that affect sandbox behavior also require a real sandboxed agent turn before handoff.
Documentation-only changes need no verification. If the user explicitly requests narrower
verification, follow that request and state what was not run.

## Permissions

- Do not delete branches or remove worktrees.
- Use the `git-publish` skill for branch publication instead of invoking `git push` directly.
