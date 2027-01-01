# Publish the plugin on npm: Review-Fix Round 02

**Review context:** PR #61, `main` (709a325) to `4b881fa`, with a clean working tree. The PR had 7
unresolved inline threads and no conversation comments. Round 01 (tasks 01–04) addressed earlier
findings and touched no workflow file, so none of these threads is addressed at `4b881fa`.

**Decisions recorded with the operator:**

- **D1 (F1):** Do not add Dependabot with this PR, but prepare everything to be Dependabot
  compatible: keep every action pin in the form `uses: …@<full-sha> # vX.Y.Z` and centralize the
  Node version per workflow file. A future `.github/dependabot.yml` for `github-actions` then works
  against the existing pins unchanged.
- **D2 (F2):** Drop the global `npm@11.15.0` install in the staging job and guard the bundled npm
  instead. This supersedes the exact pin mandated by `plan.md:89` and
  `tasks/04-release-workflow.md:51`; the historical plan files stay untouched and this round records
  the deviation.
- **D3 (F7):** Remove the README paragraph only. This deviates from `spec.md:131-132` and
  `tasks/01-registry-listing-and-readme.md:56-58`; the deviation is recorded here and the historical
  spec/task files stay untouched.
- **D4 (F4):** Use the corrected test name (“a private package’s scripts and dependencies are
  excluded from its published manifest”), not the literal GitHub suggestion, whose wording excludes
  the package instead of its fields.

**Approved findings:**

- **F1 (low):** `node-version: 26` is repeated 4× across `ci.yml` and `release.yml`, and action
  SHA pins repeat per job (setup-node ×4, checkout ×3, pnpm/action-setup ×2). A bump is a
  multi-line manual edit and CI and release can drift onto different Node versions.
- **F2 (low):** The staging job installs exactly `npm@11.15.0` — the spec minimum, written twice
  (step name and command at `release.yml:52-53`) over Node 26’s newer bundled npm. The two literals
  can drift apart, and the minimum becomes a stale downgrade pin.
- **F3 (low):** `packageDirectoryFor` (`scripts/package-contents.mjs:65`) does not say it returns
  the `node_modules` package directory owning a bundled input path; it has no doc comment.
- **F4 (low):** The test at `test/packaging/package-contents.test.mjs:54` is misnamed: it proves
  `private`/`scripts`/`dependencies`/`devDependencies` are excluded from the published manifest and
  `publishConfig.access` is public.
- **F5 (low):** The test at `test/packaging/package-contents.test.mjs:149` does not say what
  “listed once” proves: two bundled files from one package must produce a single notice.
- **F6 (low):** The test at `test/packaging/package-contents.test.mjs:177` buries its distinct
  behavior under “listed once”: a scoped package is listed under its full `@scope/name`, never
  truncated to the bare name.
- **F7 (low):** The “Switching from a directory install” paragraph (`README.md:16-18`) is
  maintainer-only in practice and should leave the published README.
- **O1 (optional):** `npm install --global` runs registry code inside the `id-token: write` staging
  job (`release.yml:41,53`). Task 02 removes that install surface.
- **E1 (evidence gap):** No recorded verification results for `4b881fa` were in the review
  materials; round 01 already noted the integration suite had not run while the PR was a draft. No
  code fix: require a green `integration` CI job before merging.

**Fix strategy:** Four independent tasks. Task 01 centralizes the Node version and keeps pins
Dependabot-ready (no Dependabot config in this PR). Task 02 is the only behavior change: staging
uses the bundled npm behind a version guard. Task 03 renames only, with no assertion changes.
Task 04 removes one README paragraph. No production code under `src/` changes.

**File tree:**

```text
.github/workflows/
├─ ci.yml (modified)
└─ release.yml (modified)
README.md (modified)
scripts/
└─ package-contents.mjs (modified)
test/packaging/
└─ package-contents.test.mjs (modified)
```

**Verification baseline:** `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
and `pnpm test:integration`, in that order — plus the per-task checks below. The workflow files run
only on a tag push or in CI, so a green CI `check`/`integration` run on the PR is the workflow
evidence; `release.yml` itself first really executes at the Task 06 rollout.

| Done | Task | Objective | File |
|---|---|---|---|
| [x] | 01 Centralize the workflow Node version | One Node literal per workflow file; pins stay Dependabot-compatible | [tasks/01-centralize-workflow-node-version.md](tasks/01-centralize-workflow-node-version.md) |
| [x] | 02 Use the bundled npm in staging | No global npm install; staging fails unless bundled npm is 11.15.0 or newer | [tasks/02-use-bundled-npm-in-staging.md](tasks/02-use-bundled-npm-in-staging.md) |
| [x] | 03 Clarify package-contents names | The helper and three tests say what they prove | [tasks/03-clarify-package-contents-names.md](tasks/03-clarify-package-contents-names.md) |
| [x] | 04 Remove the directory-switch paragraph | The published README drops the maintainer-only switching note | [tasks/04-remove-readme-directory-switch-paragraph.md](tasks/04-remove-readme-directory-switch-paragraph.md) |

**Finding map:**

| Finding | Outcome |
|---|---|
| F1 (U1, thread 5103848485) | Task 01; Dependabot config itself deferred out of this PR by D1 |
| F2 (U2, thread 5103881616) | Task 02 |
| F3 (U3, thread 5103993041) | Task 03 |
| F4 (U4, thread 5104032071) | Task 03, wording corrected per D4 |
| F5 (U5, thread 5104039802) | Task 03 |
| F6 (U6, thread 5104045436) | Task 03 |
| F7 (U7, thread 5117874997) | Task 04 |
| O1 | Task 02 removes the global-install surface |
| E1 | No code fix: green `integration` CI job required before merge |
