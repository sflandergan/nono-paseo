# Task 05: Move the feature index to role documents

**Objective:** Remove the feature-index link from the always-loaded `AGENTS.md` and load the index
in the roles that use it.

**Findings / requirement IDs:** F4; N12.

**Dependencies:** None.

## Files

- `AGENTS.md`
- `docs/agents/brainstorm.md`, `docs/agents/planner.md`, `docs/agents/bugfix.md`,
  `docs/agents/review-code.md`

`idea.md:9` and `finish.md:9-10` already load the index; leave them unchanged. Do not modify
installed skills under `.agents/skills/`, `docs/features/index.md`, or any other file.

## Steps

- [ ] In `AGENTS.md` `Project Context`, delete the sentence "Feature information lives in the
  [feature index](docs/features/index.md); do not duplicate it here." (currently `:7-8`). Keep the
  rest of the section.
- [ ] Add one bullet to each of the four role documents' `Load` list, placed after the
  `docs/adr/index.md` bullet:

  ```markdown
  - `docs/features/index.md` for implemented capabilities and the capability maps it links
  ```

  In `review-code.md` the ADR line is inside a combined bullet; add the new bullet directly after
  that bullet. Keep each file's other lines unchanged.
- [ ] Read all five final files in full. Confirm no remaining reference to the feature index exists
  in `AGENTS.md`, and that each of the four roles lists it exactly once.

## Verification

Documentation-only: no application checks. Run
`grep -rn "features/index.md" AGENTS.md docs/agents` and confirm the hits are exactly `idea.md`,
`finish.md`, `brainstorm.md`, `planner.md`, `bugfix.md` and `review-code.md`.

## Commit

```text
docs: load the feature index in the roles that use it
```
