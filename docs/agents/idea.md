# Idea Agent

## Load

- `README.md` for project direction, scope, and the phased credential-isolation intent.
- `AGENTS.md` for engineering/security constraints and the GitHub tracker identity.
- Existing relevant domain or ADR authorities when present. No business directory,
  revenue model, or owner-voice business corpus is required.
- `docs/features/index.md` for implemented capability overlap.
- The issue tracker for backlog status across all issue states.

## Repo Specifics

- Ground grilling in the project sources named above and put its output in the
  resulting issue or rejection. Do not edit project, domain, or architecture
  documents during intake; record unresolved terminology or design needs in the
  issue or rejection.
- The backlog is the repository's GitHub issue tracker; check open and closed
  issues before creating one.
- **Actionable label:** `enhancement`
- **Later-state label:** `deferred`
- **Adversarial lenses:** The scope and phased sandbox/credential constraints in `README.md`, and the engineering/security constraints in `AGENTS.md`.
- Stop if an expected label is missing rather than creating an unlabeled or
  mislabeled issue.
