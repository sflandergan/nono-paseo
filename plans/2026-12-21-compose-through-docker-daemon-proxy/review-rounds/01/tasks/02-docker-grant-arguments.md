# Task 02 — Precise Docker grant assertions and extracted Docker grant arguments

## Objective

Make the nono launch test prove the Docker client configuration directory is granted
read-write (`--allow`) and each Docker CLI plugin file read-only (`--read-file`), and extract the
Docker grant arguments from `buildNonoArguments` into a named function.

Findings: F1, O1. PR threads 5008519155, 5008340123.

## Files

- Modify: `src/runtime-security/profile-application/nono.ts`
- Modify test: `test/runtime-security/profile-application/nono.test.ts`

## Dependencies

Task 01 (field `dockerCliPluginFiles: readonly FilePath[]`).

## Interfaces

- No exported API change. New private function in `nono.ts`:
  ```ts
  /**
   * The Docker grants of one launch: read-write for the Docker client configuration directory,
   * read-only per Docker CLI plugin file, read-write for the buildx directory, and connect-only
   * for the Docker daemon proxy socket, each only when present.
   */
  function dockerGrantArguments(input: Pick<BuildNonoLaunchCommandInput,
    "dockerClientConfigurationDirectory" | "dockerCliPluginFiles" | "buildxDirectory" |
    "dockerProxySocketPath">): string[]
  ```
  `buildNonoArguments` spreads `...dockerGrantArguments(input)` where the four Docker entries are
  today; argument order is unchanged.

## Steps

- [ ] **Step 1: Failing assertion.** In `nono.test.ts`, add a helper beside `grantedDirectories`:
  ```ts
  function argumentsAfter(launch: readonly string[], flag: string): string[] {
    const values: string[] = [];
    for (let index = 0; index < launch.length - 1; index += 1) {
      if (launch[index] === flag) values.push(launch[index + 1]);
    }
    return values;
  }
  ```
  Rename the test "a Docker client configuration directory gains a read-write grant and each
  Docker CLI plugin a read-only file grant" to
  `a Docker client configuration directory is an --allow grant and each Docker CLI plugin file a --read-file grant`
  and replace its directory assertion with
  `assert.ok(argumentsAfter(launch, "--allow").includes(dockerClientConfigurationDirectory))` plus
  `assert.ok(!argumentsAfter(launch, "--read").includes(dockerClientConfigurationDirectory))`;
  replace `grantedFiles(...)` with `argumentsAfter(launch, "--read-file")` and delete
  `grantedFiles`. Temporarily change `nono.ts` to emit `--read` for the directory and run
  `node --test test/runtime-security/profile-application/nono.test.ts`; expect this test to fail.
  Revert the temporary change; expect pass.
- [ ] **Step 2: Extract `dockerGrantArguments`** per Interfaces. Run the nono test file; all
  tests, including the full launch-vector test, pass unchanged.
- [ ] **Step 3: Verify.** `pnpm run format`, `pnpm run typecheck`, `pnpm test`.
- [ ] **Step 4: Commit:**
  `Assert the Docker client configuration grant mode and extract Docker grant arguments (#40)`
