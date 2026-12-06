# Task 01: Apply the nono profile to OpenCode launches

**Objective:** Apply the official nono OpenCode profile whenever Paseo opens a built-in OpenCode agent.

**Dependencies:** None. Read `../spec.md`, `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`, and the Runtime Security glossary before implementation.

## Files

- Modify `package.json`, `pnpm-lock.yaml`, and `tsconfig.json`.
- Replace the empty `src/index.ts` with `src/index.server.ts`, using `git rm` for the old entry.
- Create `src/runtime-security/profile-application/apply-profile.ts`, `scope.ts`, and `nono.ts`.
- Create matching `apply-profile.test.ts`, `scope.test.ts`, and `nono.test.ts` under `test/runtime-security/profile-application/`.

## Steps

- [ ] Configure the existing Node test runner for unit tests only: set `test` to `node --test test/runtime-security/profile-application/*.test.ts`. Keep TypeScript strict/NodeNext, include source and unit tests, enable Node types and `.ts` import extensions with `noEmit`. Set pnpm to `12.26.0`; add exact dev dependencies `@getpaseo/plugin@0.18.2`, `@types/node@26.6.11`, and `typescript@7.0.2`. Run `pnpm install`.
- [ ] Develop each behavior below test-first: write a failing behavior assertion, run the focused command, implement the smallest change, and rerun. Missing imports and fixture failures do not establish the intended behavior. Tests describe the triggering situation and observable outcome.

| Owner | Required behavior and focused evidence |
|---|---|
| `scope.ts` | Use the attached workspace directory for both local projects and worktrees; for standalone agents use their requested directory. Canonicalize existing absolute directories, check that they are directories, and reject a requested directory outside the selected scope. Resolve symlinks before comparing path components. A real child named `..cache` is inside; a sibling sharing a textual prefix is outside. |
| `nono.ts` | Discover an executable through the daemon PATH and return its canonical absolute path. Check `nono profile show nolabs-ai/opencode --json` without installing anything; command failure or an unusable description prevents launch with a corrective action. Do not compare the installed version with the tested version. Construct the exact executable-and-arguments array below, retaining spaces and shell metacharacters as literal path characters. |
| `apply-profile.ts` | Select only `request.provider === "opencode"`, for every opening reason and purpose, including background/history. Obtain the attached workspace through `context.paseo.workspaces.ref(request.workspaceId).refresh()` and its `directory`; unavailable workspace data prevents launch. With no workspace use `request.cwd`. Apply the scope and prerequisite checks and preserve every unrelated request field. Leave other built-in and custom provider IDs unchanged without checking nono. |
| `src/index.server.ts` | Default-export the server contribution, register `agent.open.before` with `server.addHook`, and return registration cleanup. Keep domain logic in profile application. Installed activation/deactivation is verified in Task 03, without a separate forwarding-entry test. |

- [ ] Use **profile application** in project names: `applyProfile` for the operation and `buildNonoArguments` for argument construction. Keep `wrap` and `PluginLaunchWrap` only where the public Paseo SDK requires those names. Do not introduce project-owned wrapper types, wrapper helpers, or a parallel lifecycle abstraction.
- [ ] Return the launch arguments through Paseo's required `request.wrap` field. Refuse an existing different value; retain an identical value. Do not inspect or replace the OpenCode command or suppress an incompatible external-server failure. Preserve cancellation when checking prerequisites; bound subprocess work within Paseo's 30-second hook budget.

```text
<absolute-nono> run --silent --profile nolabs-ai/opencode --workdir ROOT --allow ROOT --allow /tmp --
```

- [ ] Assert this argument vector once, in `nono.test.ts`. At the hook boundary test provider selection, workspace selection, conflict handling and preservation of launch settings; do not repeat the vector or prerequisite error wording. Keep prerequisite error coverage at its owning subprocess boundary, using a small process fixture only where necessary. Task 03 establishes real pack behavior.
- [ ] Keep filesystem fixtures beneath `${TMPDIR:-/tmp}/nono-paseo/`, create the parent with mode `0700`, and remove fixtures after each test. Compare canonical paths with canonical paths so macOS `/var` aliases do not break assertions. Invalid prerequisite cases must first have a valid workspace fixture. Test helpers stay in tests; do not add production configuration solely to inject test doubles.

Example behavior names: “opening a non-OpenCode agent leaves its launch unchanged”, “an agent directory outside its workspace prevents launch”, and “a missing nono installation prevents an OpenCode launch”. Name remaining cases by the same situation/outcome rule.

## Verification

During development, run the relevant focused command:

```bash
node --test test/runtime-security/profile-application/scope.test.ts
node --test test/runtime-security/profile-application/nono.test.ts
node --test test/runtime-security/profile-application/apply-profile.test.ts
```

After all three files exist:

```bash
pnpm run typecheck
pnpm test
```

Require exit 0 with no failed unit tests. Do not install on the user's daemon. Controller-owned artifact and real runtime acceptance follow in Tasks 02–03. Before handoff, perform the exported-declaration/function-size audit required by `docs/CODING_GUIDELINES.md`.

## Commit

Stage only the files above and commit: `feat: apply the official nono profile to OpenCode launches`.
