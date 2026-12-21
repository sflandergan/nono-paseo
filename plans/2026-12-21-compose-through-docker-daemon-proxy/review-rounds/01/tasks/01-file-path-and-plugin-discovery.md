# Task 01 — FilePath value object and per-plugin discovery results

## Objective

Introduce a general `FilePath` value object beside `DirectoryPath`, make Docker CLI plugin
discovery return, for compose and buildx each, either the resolved `FilePath` or the reason the
plugin is unusable, so every setup warning keeps its cause, and split listing parsing,
selection, resolution, and linking into separate functions.

Findings: F4, F5 (`dockerCliPluginPath(value)`), D1, F7 (`linkDockerCliPlugins`). PR threads
5008222256, 5008253186.

## Files

- Create: `src/runtime-security/profile-application/file-path.ts`
- Create test: `test/runtime-security/profile-application/file-path.test.ts`
- Modify: `src/runtime-security/docker-access/docker-cli-plugins.ts`
- Modify: `src/runtime-security/docker-access/docker-client-configuration.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`
- Modify tests: `test/runtime-security/docker-access/docker-cli-plugins.test.ts`,
  `test/runtime-security/docker-access/docker-client-configuration.test.ts`,
  `test/runtime-security/docker-access/docker-access.test.ts`,
  `test/runtime-security/profile-application/nono.test.ts`,
  `test/runtime-security/profile-application/apply-profile.test.ts`

## Dependencies

None. Tasks 02, 03, and 04 build on this task.

## Interfaces

Follow `docs/CODING_GUIDELINES.md` value-object rule and the existing
`src/runtime-security/profile-application/directory-path.ts` (`DirectoryPath`,
`DirectoryRole`, `resolveDirectoryPath`) exactly.

- **Produces `file-path.ts`:**
  - `export type FilePath = string & { readonly [filePathBrand]: "FilePath" }` — an existing
    regular file that was absolute and canonical when constructed (same doc wording as
    `DirectoryPath`).
  - `export type FileRole = "Docker CLI plugin"`.
  - `export async function resolveFilePath(file: string, fileRole: FileRole): Promise<FilePath>`
    — throws when the path is relative, missing, unresolvable, not inspectable, or not a regular
    file, with messages shaped like `resolveDirectoryPath`'s
    (`The Docker CLI plugin "<file>" is not an absolute path. …`, `… does not exist. …`,
    `… cannot be resolved: <cause>. …`, `… is not a file. …`).
- **Changes `docker-cli-plugins.ts`:**
  - Remove `DockerCliPluginPath`, `dockerCliPluginPath`, and the `DockerCliPlugin` interface.
  - Export `DockerCliPluginDiscovery`:
    ```ts
    /** What discovery found for one Docker CLI plugin. */
    export type DockerCliPluginDiscovery =
      | { readonly name: DockerCliPluginName; readonly file: FilePath }
      | { readonly name: DockerCliPluginName; readonly unusableBecause: string };
    ```
  - `discoverDockerCliPlugins(request)` resolves to `readonly DockerCliPluginDiscovery[]` with
    exactly one entry per name in `DOCKER_CLI_PLUGIN_NAMES` order. It still rejects with
    docker's message when `docker info` fails, is aborted, or times out, and when the listing is
    not JSON or not a JSON array; an empty listing yields an "unusable" entry per name.
  - `unusableBecause` texts (exact):
    - not in the listing: `the host Docker CLI did not report it`
    - first entry for the name has a non-empty `Err`: `the host Docker CLI reported it with an error: <Err>`
    - first entry has no string `Path`: `the host Docker CLI reported it without a path`
    - `resolveFilePath(Path, "Docker CLI plugin")` throws: `describeError(error)` of that throw
  - Private steps, each one job: `parseDockerCliPluginListing(listing): readonly ReportedDockerCliPlugin[]`
    (JSON → objects with a string `Name`; `Path` and `Err` kept as `string | null`; non-object
    entries dropped), `reportedDockerCliPluginNamed(reported, name)` (first entry for that name),
    and `discoveryFor(name, reported)` (async; turns one reported entry into a
    `DockerCliPluginDiscovery`). Selection uses `DOCKER_CLI_PLUGIN_NAMES`; no `"compose"` /
    `"buildx"` literals outside the constant.
- **Changes `docker-client-configuration.ts`:**
  - `DockerClientConfigurationDirectory.dockerCliPluginPaths` becomes
    `dockerCliPluginFiles: readonly FilePath[]` (linked files, `DOCKER_CLI_PLUGIN_NAMES` order,
    duplicates removed).
  - `linkDockerCliPlugins` becomes an orchestrator under 40 lines that calls
    `discoverDockerCliPlugins` and, per discovery entry, either warns with
    `warnDockerCliPluginNotLinked(logger, agentId, name, unusableBecause)` or calls a new private
    `linkDockerCliPlugin(directory, name, file): Promise<void>` (mkdir `cli-plugins` mode 0700,
    `symlink(file, cli-plugins/docker-<name>)`), warning with the link error on failure. Its
    `realpath` call is removed (resolution moved to discovery). The listing-failure warning is
    unchanged.
- **Changes profile application:** `BuildNonoLaunchCommandInput.dockerCliPluginPaths` becomes
  `dockerCliPluginFiles: readonly FilePath[]`, imported from `./file-path.ts`; `nono.ts` no longer
  imports from `../docker-access/`. `apply-profile.ts` passes
  `options.docker?.dockerClientConfigurationDirectory?.dockerCliPluginFiles ?? []`. The emitted
  arguments (`--read-file <file>` per plugin) are unchanged.

## Steps

- [ ] **Step 1: Failing `FilePath` tests.** Create `test/runtime-security/profile-application/file-path.test.ts`
  mirroring `directory-path.test.ts`: a regular file behind a symlink resolves to its canonical
  real path; a relative path, a missing path, and a directory each reject with the role named in
  the message. Run `node --test test/runtime-security/profile-application/file-path.test.ts`;
  expect failure (module missing).
- [ ] **Step 2: Implement `file-path.ts`** per Interfaces. Re-run; expect pass.
- [ ] **Step 3: Failing discovery tests.** Rewrite `test/runtime-security/docker-access/docker-cli-plugins.test.ts`
  so the fake listing names real files created in the test's temp directory (discovery now
  resolves them). Tests (exact names):
  - `a listing with compose, buildx, and scout yields the resolved compose and buildx files in that order`
  - `a buildx entry reported with an error is unusable with docker's own error text`
  - `an empty listing reports both plugins as not reported by the host Docker CLI`
  - `a host Docker CLI plugin listing that is not JSON is rejected`
  - `a plugin reported with a relative path is unusable with the resolution error`
  - `a plugin whose reported file is missing is unusable with the resolution error`
  - `only the first listing entry for a plugin name is used`
  Run the file; expect failures.
- [ ] **Step 4: Implement discovery** per Interfaces. Re-run; expect pass.
- [ ] **Step 5: Adapt client configuration.** Update `docker-client-configuration.ts` and its
  test file for `dockerCliPluginFiles`; extend the existing "a host listing that fails …" and
  "… without buildx …" assertions only as far as the renamed field requires (Task 04 renames
  tests). Add one test:
  `a reported plugin whose file is missing is not linked and the warning names the resolution error`
  (listing names a non-existent absolute path for buildx; assert no `docker-buildx` link, compose
  still linked, and a warning containing `buildx` and `does not exist`). Run
  `node --test test/runtime-security/docker-access/docker-client-configuration.test.ts`; expect pass.
- [ ] **Step 6: Adapt profile application.** Rename the field in `nono.ts`, `apply-profile.ts`,
  `docker-access.test.ts:394`, `apply-profile.test.ts`, and every `nono.test.ts` call site.
  In `nono.test.ts`, replace `dockerCliPluginPath("/usr/local/libexec/…")` with files created in
  the fixture and resolved through `resolveFilePath`.
- [ ] **Step 7: Audit.** Confirm `grep -rn "DockerCliPluginPath\|dockerCliPluginPath" src test`
  prints nothing, `grep -n '"compose"\|"buildx"' src/runtime-security/docker-access/docker-cli-plugins.ts`
  prints only the `DOCKER_CLI_PLUGIN_NAMES` line, and every changed function body is at most 40
  lines.
- [ ] **Step 8: Verify.** `pnpm run format`, `pnpm run typecheck`, `pnpm test`; all pass.
- [ ] **Step 9: Commit** only this task's files:
  `Resolve Docker CLI plugins to file paths and report why one is unusable (#40)`

## Expected outcome

Each plugin that cannot be linked produces a warning with its concrete cause (not reported,
docker's `Err` text, or the resolution error); the nono launch vector is unchanged for linked
plugins.
