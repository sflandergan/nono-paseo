# Agent Workflow Extension Guide

Use this guide when changing coding assistant workflows, agents, or reusable skills.

## Boundaries

- `docs/agents/*.md` files are role loading and reference contracts. Keep them focused on which repository docs an agent must load for a workflow; workflow behavior belongs in the matching skill.
- Workflow skills own orchestration for `idea`, `brainstorm`, `ui-design`, `planner`, `implement`, `review-plan`, `review-code`, and `finish`. Support skills own reusable helper mechanics, scripts, and methodology; do not move role-level orchestration into a support skill.
- `opencode.json` owns the OpenCode `build` agent and model assignments. Harness-native worker definitions live in `.claude/agents/`, `.opencode/agents/`, and `.codex/agents/`.

## Installed Skill Layout

- `.agents/skills/<name>/SKILL.md` holds the shared body for each installed skill.
- `.claude/skills/<name>` is a symlink to the matching `.agents/skills/<name>` directory. Claude Code reads the same shared body; do not duplicate skill bodies or replace the symlinks with copies.
- `.opencode/agents/` defines the `explore`, `implement-task`, and `ui-design-task` worker subagents. `.claude/agents/` and `.codex/agents/` define the worker agents for their harnesses.
- `.agentic-coding.json` and `skills-lock.json` are read-only installation provenance. Tracked edits to an installed skill body are local customizations that a later setup run must present for a retain/replace decision. Never rewrite the pinned release hashes to conceal a local difference.

## Workflow Order

The canonical workflow follows this sequence, where each step is a human-initiated invocation:

```
idea → brainstorm → [ui-design when required] → planner → implement → review → finish
```

- **`idea`** — Developer-tooling intake. Grounds the idea, checks the issue tracker, and produces a complete issue or a reasoned rejection; writes no spec, plan, or code.
- **`brainstorm`** — Produces or refines the spec and records the `ui-design` marker. Stops at the approved spec.
- **`ui-design`** — Conditional on an approved specification marking `ui-design: required`. Produces approved presentation work through the two UI roles; see [UI-design activation](#ui-design-activation).
- **`planner`** — Produces the `plan.md` index and its `tasks/NN-<slug>.md` files with TDD steps; ships no open questions.
- **`implement`** — Executes the plan task by task, dispatches `implement-task` workers (and `ui-design-task` for bounded presentation corrections), and owns production integration and final verification.
- **`review`** — `review-plan` reviews specs and plans and finalizes the reviewed artifacts after approval; `review-code` reviews diffs and PRs and writes an approved fix plan under `plans/**` when fixes need planning. Both report findings before editing.
- **`finish`** — Decides which durable documentation should change, reconciles feature maps, glossary, and ADRs, cleans up the completed plan, and publishes the verified branch.

Human checkpoints (spec review, plan review, code comments) sit between the automated steps.

## GitHub PR comment workflow boundary

- The `github-pr-comments` skill owns reading PR comments, classifying comment target types, obtaining exact IDs, and posting approved replies through project scripts.
- Review agents own deciding what the comments mean, validating technical claims, combining them with independent review findings, and suggesting fixes.
- Approval to dispatch fixes or edit review artifacts does not authorize posting GitHub comments. Posting exact replies requires separate explicit approval.

## Draft-First GitHub Pull-Request Publication

Publication is handled by one authored support skill, which is not a remote skill:

- **`git-publish`** — Load the skill and run `bash scripts/publish-branch.sh` from that skill's root. It provides guarded Git/GitHub branch publication, rejects protected branches, prints the existing PR URL or creates a draft PR, and supports retained-head updates via `--existing-pr`, `--expected-head`, and `--head-branch`.

The retained-head lease exception is limited to a fully qualified `--force-with-lease=refs/heads/<head>:<expected-sha>` and requires explicit human authorization per invocation. It has no weaker-force fallback; no other force push is authorized.

## UI-design activation

The `ui-design` workflow is conditional: the approved specification must mark `ui-design: required`. This repository has no approved plugin UI, presentation roots, or preview adapter installed, so the two UI roles cannot run until a real future UI specification supplies the activation configuration listed in `docs/agents/ui-design.md`.

`docs/agents/ui-design.md` and `docs/agents/ui-design-task.md` own the preview adapter contract, presentation-root allowlist, and Paseo host-reference inventory. Do not duplicate those constraints here.

## Support and Worker Skills

Seven skills set `user-invocable: false` and are loaded by a workflow instead of being invoked directly:

| Skill | Kind | Callers |
|---|---|---|
| `feature-documentation` | Hidden support | `finish` |
| `git-publish` | Hidden support | `brainstorm`, `planner`, `implement`, `review-plan`, `review-code`, `finish` |
| `github-pr-comments` | Hidden support | `review-plan`, `review-code` |
| `implement-task` | Hidden worker | `implement` controller; `review-code` for user-approved trivial review-scoped fixes |
| `ui-design-task` | Hidden worker | `ui-design` controller; `implement` controller for bounded presentation corrections |
| `planning-structure` | Hidden support | `planner`, `review-code` |
| `verification-before-completion` | Hidden support | `implement-task`, `implement`, `finish` |

## Default Placement Rules

- Role behavior by default belongs in the matching workflow skill's `SKILL.md`.
- A role's required loads belong in the matching `docs/agents/*.md` role doc.
- Shared helper mechanics belong in the matching support skill.
- OpenCode agent configuration and model assignments belong in `opencode.json`; native worker definitions belong in the harness directories above.
- If a change affects multiple harnesses, update the shared skill body plus every affected native definition in the same plan and verify they remain aligned.

## Agent and Skill References

- **OpenCode.** The `build` agent runs workflow skills and dispatches worker subagents by name with the `task` tool (e.g., `explore`, `implement-task`). A workflow skill may dispatch those workers.
- **Claude Code.** Skills are invoked by the user with `/skillname`. Worker subagents are dispatched via the Agent tool with a leading `@` (e.g., `@explore`). `.claude/agents/explore.md` shadows the built-in `Explore`, which would otherwise inherit the main conversation's model, and runs it read-only on Haiku.
- **Codex.** Native worker definitions live in `.codex/agents/*.toml` and direct the worker to invoke the matching skill by name.
- **Shared skills** provide reusable mechanics — wrappers, scripts, methodology — and may be referenced by `/name` because they are not workflow orchestration.
- **Cross-workflow hand-offs** are the user's responsibility: a workflow skill should not name another workflow skill (e.g., `/brainstorm`, `/planner`) in its body.
