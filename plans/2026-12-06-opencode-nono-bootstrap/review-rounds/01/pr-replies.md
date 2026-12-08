# Exact draft PR reply batch

PR: <https://github.com/sflandergan/nono-paseo/pull/10>.

**Approval status: not approved for posting.** The maintainer approved the fix plan only. These are replies to existing inline threads, not instructions to resolve them.

No reply claims passing integration or completion of the planned fixes. Unresolved architecture/README, naming/types, and R28 threads are excluded. R23/R24 replies describe implemented assertions and explicitly preserve unaccepted runtime status.

The proposed batch contains these 18 inline-thread replies:

## R07

- Target type: inline thread
- `thread_id`: `4818160595`
- Body:

> The spec now distinguishes local-project and worktree workspaces explicitly (spec.md:71–77). The hook reads the attached workspace's directory rather than deriving scope from the source checkout. Both selections have unit cases in apply-profile.test.ts:218–266. Real integration acceptance is still pending.

## R08

- Target type: inline thread
- `thread_id`: `4818162613`
- Body:

> Agreed: nono and the OS enforce access through symlinks. The plugin only canonicalizes and validates the directory scope it grants; spec.md:79–83 now makes that distinction explicit. The scope unit tests cover canonicalization and rejection of an outside target. Real symlink enforcement remains an integration gate, and the new review plan also records the missing existing-file/symlink write checks.

## R09

- Target type: inline thread
- `thread_id`: `4818168464`
- Body:

> The spec now describes a tested compatibility baseline, not versions the plugin controls (spec.md:87–93). The runtime does not reject a version solely for differing from that baseline. Installation/update ownership is being reconsidered separately under R28; the current code does not install or update packs.

## R10

- Target type: inline thread
- `thread_id`: `4818174665`
- Body:

> Users only need nono installed on the daemon PATH; they do not configure an absolute path. Internally, Paseo's launch-wrap contract requires an absolute executable, so the plugin discovers nono on PATH and canonicalizes it. This is stated in spec.md:95–98 and the pinned SDK's lifecycle.d.ts:64–70.

## R11

- Target type: inline thread
- `thread_id`: `4818177362`
- Body:

> The evidence is Paseo's public hooks documentation, “Run the harness behind a launch wrap”: OpenCode starts its server in opencode-home under the Paseo home, then receives the session directory over its protocol. Spec.md:98 now links that contract. The review separately flags that our /tmp daemon-home fixture does not establish compatibility with the ordinary daemon-home layout.

## R12

- Target type: inline thread
- `thread_id`: `4818187867`
- Body:

> Yes—nono 0.83.0 has opt-in Linux runtime capability elevation, including terminal/webhook approval backends; it is disabled by default and is not equivalent on macOS. Existing issue #11 tracks exploring a supported Paseo integration: https://github.com/sflandergan/nono-paseo/issues/11. This remains follow-up work, not an initial-release acceptance requirement.

## R13

- Target type: inline thread
- `thread_id`: `4818195461`
- Body:

> Paseo retains control of the OpenCode session and dedicated server lifecycle. The plugin only returns nono's executable/argument prefix through wrap; Paseo appends its own OpenCode server command and continues to own transport, cancellation, close, and cleanup. Spec.md:148–157 describes that ownership; no replacement provider or transport is introduced.

## R15

- Target type: inline thread
- `thread_id`: `4818997631`
- Body:

> The package now pins pnpm 12.26.0. The implementation plan records the dated checks of the other developer tools and their exact selected versions, reflected in package.json and the lockfile. Paseo/SDK and sandbox runtime versions remain a deliberate compatibility baseline; this is not a claim that those pins are the latest releases today.

## R16

- Target type: inline thread
- `thread_id`: `4819004189`
- Body:

> The custom configurable copier/generated forwarding entrypoint was removed. scripts/build.mjs now uses esbuild to bundle the actual src/index.server.ts and copies the manifest, leaving only those two runtime files in the installable artifact.

## R17

- Target type: inline thread
- `thread_id`: `4819013384`
- Body:

> The hook now uses Paseo's attached workspace information through workspaces.ref(workspaceId).refresh(), without rediscovering a Git root. The refreshed descriptor's property is workspaceDirectory; directory is the handle getter. The review plan records that correction to the original task wording. Standalone agents use their requested directory.

## R18

- Target type: inline thread
- `thread_id`: `4819020940`
- Body:

> The replacement tests separate ownership: nono.test.ts owns prerequisite subprocess behavior and the single exact argument-vector assertion; apply-profile.test.ts owns provider/workspace selection, conflicts, and preservation of launch fields. A valid prerequisite/workspace fixture is setup, rather than an unrelated assertion.

## R19

- Target type: inline thread
- `thread_id`: `4819036414`
- Body:

> There is no user-configured executable path. The implementation searches the daemon PATH directly, checks that a candidate is executable, and returns its canonical absolute path, as Paseo requires. It does not need to invoke the external which utility; the symlink/canonical-path behavior has a focused unit case.

## R20

- Target type: inline thread
- `thread_id`: `4819042154`
- Body:

> The replacement prerequisite tests invoke a small executable fixture and assert observable command arguments, refusal errors, and cancellation at the subprocess boundary. They do not claim that a fabricated profile response proves real pack compatibility; that proof belongs to the real Docker integration gate, which is not yet recorded accepted.

## R21

- Target type: inline thread
- `thread_id`: `4819045650`
- Body:

> The old project-owned wrapper terminology was replaced with profile-application modules and operation names. The later specific requests for resolveWorkspaceDirectory, buildNonoLaunchCommand, workspace-scope naming, and the directory-role parameter are preserved as open fixes in review-rounds/01; they are planned, not implemented yet.

## R22

- Target type: inline thread
- `thread_id`: `4819054312`
- Body:

> The replacement coverage tests concrete scope/prerequisite behavior at its owning layer and real file-copy outcomes with fresh nonempty tokens in integration. The review still found an independent gap: writes only target new filenames, not the existing denied fixtures. Review-rounds/01 Task 01 records the required existing-file and symlink modification checks.

## R23

- Target type: inline thread
- `thread_id`: `4832926815`
- Body:

> The current test executes setup.mjs via container.exec as the Paseo/OpenCode user. Runtime fixtures, the linked worktree, workspace state, and disposable daemon home are created inside the container; teardown is registered immediately after startup. This confirms the code layout, not a passing runtime gate—Task 03 acceptance is still pending.

## R24

- Target type: inline thread
- `thread_id`: `4832961914`
- Body:

> The current suite contains the requested cat INPUT > RESULT cases: an inside-worktree copy checks matching bytes, while denied home/sibling/symlink reads write results inside the granted worktree and require permission failure plus empty result files and unchanged inputs. These are implemented assertions; real integration acceptance and the actual timeline exit-result shape still need recorded evidence.

## R26

- Target type: inline thread
- `thread_id`: `4848914568`
- Body:

> This can happen when an earlier hook/plugin has already selected a different launch wrap. Paseo permits later hooks to omit wrap or return the identical value, but rejects a different one; the unit test covers that refusal. It is not a saved flag from an earlier opening—wrap is launch-only and is not persisted on the agent.

## Posting boundary

Before posting, present this exact batch and ask the maintainer to approve all 18 target/thread/body combinations. Use the GitHub-PR-comments reply helper only after approval. Do not mark threads resolved or post a different body under that approval.
