# Coding Guidelines

These rules govern TypeScript written for this project. Installed Bash helpers retain the style of
their surrounding code and their own behavioral tests; TypeScript declaration and function-size
audits do not apply to bundled shell or browser code.

## Package commands

- Use pnpm when package scripts exist.
- Do not assume a workspace or use package filters without an actual workspace configuration.
- Prettier owns layout; run `pnpm run format` before handoff. Do not hand-wrap or compress code to
  satisfy a style.

## Types and exports

- Treat untrusted values as `unknown`, narrow and validate them at the boundary that owns the input,
  and avoid `any`.
- Prefer named exports and `as const` values over enums.
- Required Paseo entrypoints must retain their host-required filenames and default exports.
- Use `PascalCase` for types and `camelCase` for values and functions. Use kebab-case for ordinary
  project modules; host-required entrypoint filenames are explicit exceptions.

## Domain language and structure

- Use established domain terminology when an actual glossary exists. Name technical mechanics by
  their effect. If a change needs a domain concept no glossary defines, request design or domain
  clarification rather than inventing glossary authority.
- Keep orchestration and implementation at distinct abstraction levels.
- Prefer straightforward composable functions and returned data over unnecessary mutation.
- A changed TypeScript function-like body over 40 physical lines requires decomposition review.
  Retaining it requires a concrete sequential or declarative readability reason. Never compress
  formatting to evade review.

## File organisation

- **One concern per file.** A file owns one concept and its name says what it contains. Do not
  park unrelated helpers in a file because it is nearby.
- **A header comment states the file's purpose** in one or two sentences, in the first comment
  after the imports.
- **Order within a file, top to bottom:** imports; exported types and interfaces (the contract);
  constants and data tables; exported functions, entry points first; private helpers.
- **Callers go above callees.** A private helper sits after the first function that uses it, so a
  reader can stop after the exported section and understand the file.
- **Do not interleave** exported and private declarations, or two concerns, in one section.
- **Shared helpers live in a leaf module** that no feature module imports from a sibling. Do not
  copy a helper into a second file.
- **Dependencies point one way:** value objects, then leaf modules, then feature modules, then the
  entrypoint. No module imports the module that composes it, even for types.
- **Never mutate an argument.** Return a new value. A function whose name reads like a query must
  not change its input.

## Errors and documentation

- Propagate errors or report enough operation and target context to diagnose them.
- Do not swallow failures or log credentials.
- Comments explain non-obvious constraints, security, lifecycle, compatibility, or trade-offs. They
  do not narrate code or cite plan-task history.
- Changed exported declarations document meaningful contracts, invariants, and lifecycle, error, or
  security behavior where applicable. Do not manufacture filler JSDoc that restates types.

## Paseo integration

- Follow the public Paseo SDK's runtime and import boundaries and its required entrypoint contract.
- Do not import Paseo internals or assume this plugin is a standalone web app.

## Changed-code audit

Enumerate every changed item before handoff:

- each changed exported TypeScript declaration, with its path and line;
- each changed TypeScript function-like body over 40 physical lines, with its path and line; and
- each changed TypeScript file: its stated purpose, whether its sections follow the file
  organisation order, and a split-or-justify note when it exceeds about 250 lines.

For each item, report the correction made or a concrete exception that justifies retaining it. This
audit adds no lint dependency and no blanket documentation generator.
