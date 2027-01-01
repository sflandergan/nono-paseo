# Contributing to nono-paseo

**Start every pull request with a spec and a plan, and wait for the maintainer's approval before
you write any implementation.** Agreeing on the direction first is much easier than redirecting
finished code. A pull request that arrives with an implementation but no approved spec and plan
will be sent back to this step.

This applies to features, bug fixes, and refactorings. Only changes that touch no code, tests,
build, or CI configuration, such as a typo or a documentation correction, can skip it.

## 1. Create a branch

Look for an [existing issue](https://github.com/sflandergan/nono-paseo/issues), or open one
describing the problem. Then fork the repository and create a branch named `feature/…`, `fix/…`, or
`chore/…`, including the issue number: `fix/53-restrict-docker-builder-exec-user`.

## 2. Write the spec and the plan

The repository ships the workflow as agent skills. Run them in your coding agent, in this order:

1. [`brainstorm`](.agents/skills/brainstorm/SKILL.md) works out the design with you and writes the
   spec: what changes, why, and what is out of scope.
2. [`planner`](.agents/skills/planner/SKILL.md) turns the spec into a plan: the files, types, and
   behavior that change, split into tasks with their tests.

In Claude Code, for example, run `/brainstorm <idea or issue>`, then
`/planner plans/<feature-dir>/spec.md`. When a skill asks for approval, it is asking you; the
maintainer's approval comes in step 3.

The result is one directory:

```text
plans/YYYY-MM-DD-feature-name/
├─ spec.md
├─ plan.md
└─ tasks/
   └─ 01-<task-slug>.md
```

You can also write these files by hand. Follow the same two skills and the
[plan format](.agents/skills/planning-structure/SKILL.md).

## 3. Open a draft pull request

Open a **draft** pull request that contains the spec and plan, plus any glossary or ADR changes they
depend on, and no implementation. Link the issue and ask for a review of the plan. The skills can
publish the branch and create the draft for you; if that fails from your fork, open it on GitHub.

For a large or uncertain change, you can open the draft with only the spec and get feedback before
planning.

Revise the spec and plan in the same pull request until the maintainer approves both there.

## 4. Implement

After approval, implement the plan on the same branch and in the same pull request. The
[`implement`](.agents/skills/implement/SKILL.md) skill can work through the tasks. If you need to
depart from the approved plan in a way that matters, update the plan and raise it in the pull
request first.

See [Building from source](README.md#building-from-source) for setup and the
[coding guidelines](docs/CODING_GUIDELINES.md) for code conventions. Before asking for a code
review, run:

```sh
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

The integration suite needs Docker; [Testing and Verification](docs/TESTING.md) covers its
requirements. If you cannot run a check, say which one and why in the pull request.

Then mark the pull request ready for review. CI skips drafts and starts at this point. Keep the
`plans/` directory during review; it is removed before merging, once lasting decisions have moved
into `docs/`.
