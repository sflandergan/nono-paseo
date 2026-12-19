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

## Absent values

- `null` means a lookup, parse, or discovery ran and found nothing usable. Such functions return
  `T | null`.
- `undefined` means a value was not supplied: optional properties and parameters (`x?: T`) and
  the result of optional chaining.
- Convert explicitly where the two meet (`value ?? undefined`, `value ?? null`). Do not return
  `undefined` for "looked and found nothing", and do not use both for the same meaning in one
  flow.

## Domain language and structure

- Name each module, type, and exported function after what it is:
  - **Domain code** — anything modelling a concept the context glossary defines — uses that
    glossary term (`AgentDockerObjects`, `docker-request-policy`). If the concept is not in the
    glossary, request design or domain clarification instead of inventing a term.
  - **Infrastructure code** — code with no domain meaning, such as parsing, transport,
    persistence, or operating-system details — is named after the single job it does
    (`strict-json`, `docker-daemon-client`, `unix-socket-path`).
  - A name that only groups things without saying what they are (`rules`, `decisions`,
    `references`, `general`, `helpers`, `utils`, `common`, `misc`, `state`, `handling`) fits
    neither and is not allowed.
- Organize modules around domain concepts (one aggregate or one kind of domain object per module),
  not around processing stages or mechanisms. All rules about one concept live with that concept.
- Model identifiers and validated domain values as value objects: branded types created only by a
  validating constructor at the boundary that owns the input, following
  `src/runtime-security/profile-application/directory-path.ts`. Exported signatures never pass an
  identifier, version, path, or other validated value as a plain `string`; plain strings are for
  protocol text and messages.
- Define each domain rule and constant once, in the module of the concept it belongs to.
- Keep the domain core free of I/O. Persistence, transport, and host-process concerns live in
  separate modules, and their vocabulary (record, store, row, request handler) stays out of domain
  names.
- The plugin entrypoint composes features; one feature does not wrap or call another feature's
  hook handling.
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
- **Keep a file's sections separate.** Do not mix exported and private declarations, or two
  concerns, in one section of a file.
- **Put a helper used by two modules in its own module.** Both modules import it from there;
  never copy it, and never import it from one of the two modules that use it.
- **Dependencies point one way:** value objects → shared helpers → feature modules → the
  entrypoint. A module never imports a module that imports it, not even for types.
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
- each changed TypeScript function-like body over 40 physical lines, with its path and line;
- each changed TypeScript file: its stated purpose, whether its sections follow the file
  organisation order, and a split-or-justify note when it exceeds about 250 lines; and
- each new module and exported type, with the glossary term or concrete effect it is named after.

For each item, report the correction made or a concrete exception that justifies retaining it. This
audit adds no lint dependency and no blanket documentation generator.
