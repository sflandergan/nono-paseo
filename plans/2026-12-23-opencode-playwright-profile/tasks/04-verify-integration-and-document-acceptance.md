# Task 04 — Verify integration and document acceptance

**Objective:** Prove Linux remains on the official pack without writing the macOS profile, document the implemented behavior and browser requirements, run the complete repository gate, and record real-agent macOS Playwright and Docker mount acceptance.

**Files:**
- Modify: `test/integration/scenarios/nono-server.ts`
- Modify: `test/integration/profile-application.test.ts` (scenario step name only)
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/features/profile-application.md`
- Modify: `docs/features/index.md`
- Modify: `docs/TESTING.md`
- Modify: `README.md`
- Test: `test/integration/profile-application.test.ts` through `pnpm test:integration`

**Dependencies:** Tasks 01–03 are complete and committed.

**Interfaces:**
- Consumes: production `selectOpenCodeProfile`, profile-aware launch construction, and same-profile mount checks; existing `containerPathExists(container, path): Promise<boolean>` and `PASEO_HOME` integration helpers.
- Produces: a Linux integration assertion that `${PASEO_HOME}/nono-paseo/profiles/opencode-playwright.json` does not exist, current architecture/feature/testing documentation, and PR evidence for macOS browser launches and Docker workspace mounts. No production API changes.

## Constraints

- The integration addition changes no fixture launch arguments: it observes the real Linux server and trusted container filesystem.
- Documentation stays present tense. The feature map points to ADR 0009 and states both project-side browser requirements without turning into test evidence or an implementation history.
- Manual acceptance uses a real sandboxed OpenCode agent, not an unsandboxed host shell. Do not widen the profile to make a failed headed check pass; record the failure and return to the user.
- The required automated gate order is typecheck, unit tests, format check, build, integration.

- [ ] **Step 1: Assert that a real Linux opening leaves no OpenCode Playwright profile**

In `test/integration/scenarios/nono-server.ts`, add:

```ts
import { containerPathExists } from "../support/commands.ts";
import { PASEO_HOME } from "../support/paseo-daemon.ts";
```

Keep the existing assertion:

```ts
assert.match(nono.cmd, /--profile nolabs-ai\/opencode/);
```

Immediately after it, add:

```ts
  assert.equal(
    await containerPathExists(
      environment.container,
      `${PASEO_HOME}/nono-paseo/profiles/opencode-playwright.json`,
    ),
    false,
    "a Linux opening wrote the macOS-only OpenCode Playwright profile",
  );
```

In `test/integration/profile-application.test.ts`, rename the existing scenario step to the concrete behavior now asserted:

```ts
  await runStep(
    t,
    "a Linux OpenCode server uses nolabs-ai/opencode and writes no OpenCode Playwright profile",
    () => scenarioNonoServer(t, environment, agent, marker),
  );
```

Do not change the scenario ordering, disposable daemon, real sandboxed turn, or any Docker scenario.

- [ ] **Step 2: Update architecture and the compact feature maps**

In `docs/ARCHITECTURE.md`, replace the opening paragraph with:

```markdown
nono-paseo is a server-only Paseo plugin. It contributes agent lifecycle hooks that route launches
of supported providers through nono. On macOS those launches use the plugin's OpenCode Playwright
profile, which extends the official `nolabs-ai/opencode` profile with narrowly named Mach-service
registration for Playwright's Chromium browsers; every other platform uses the official profile.
The plugin also mediates those agents' Docker access through a per-agent Docker daemon proxy, and
Paseo starts the sandboxed server. Domain vocabulary lives in the [Runtime Security
context](contexts/runtime-security/CONTEXT.md).
```

In the Ownership section's **nono-paseo** bullet, add this sentence without removing existing responsibilities:

```markdown
It writes and atomically rewrites the shared OpenCode Playwright profile below the trusted Paseo
home on every macOS opening, falls back to the official profile with one warning when that file
cannot be prepared, and checks or pulls only the official pack.
```

In the Process and trust boundary section, append:

```markdown
The OpenCode Playwright profile lives at
`<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`, outside agents' normal write grants,
and is never itself granted to a launch. Its only added Seatbelt rule permits registration of the
Chromium and Chrome for Testing Mach rendezvous names with numeric process IDs; everyday Google
Chrome and WebKit are not covered. An agent can claim one of those allowed names and disrupt a
Playwright browser outside the sandbox, an accepted risk recorded in ADR 0009. A nono rejection of
the profile fails the launch and is never retried unsandboxed.
```

Replace the opening paragraph of `docs/features/profile-application.md` with:

```markdown
Profile application routes openings of supported providers through nono with a validated directory
scope and read access to Paseo's OpenCode runtime directory. On macOS every opening atomically
rewrites and selects the shared OpenCode Playwright profile at
`<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`; other platforms keep the official
`nolabs-ai/opencode` launch unchanged and write no such file. A profile write or path-resolution
failure warns once and falls back to the official profile, while a missing or invalid Paseo home
still refuses the opening. The official pack is still the only pack checked or pulled, and Docker
mount permission checks read denied paths from the same profile named by the launch. For a
linked-worktree workspace whose git directory links back to it, profile application also grants
read-write access to the git common directory — which contains the git directory — so local git
writes work, accepting that the agent can rewrite the shared git configuration and plant hooks
that git later runs on the host; a git directory without a `commondir` file keeps a single
read-only grant. Failed discovery grants nothing and never refuses the launch. It also grants
read-only access to the host's GitHub CLI configuration directory when it resolves outside the
scope, so sandboxed `gh` can use the user's existing login; failed resolution grants nothing and
never refuses the launch. Paseo owns workspace and agent lifecycle, nono owns profile resolution
and OS enforcement, and this plugin selects the openings and launch profile of supported providers
and supplies launch arguments through Paseo's hook.
```

In that map's Main Packages and Entry Points section, add:

```markdown
- `src/runtime-security/profile-application/select-opencode-profile.ts` — the sole macOS/official
  profile choice and warned official-profile fallback.
- `src/runtime-security/profile-application/opencode-playwright-profile-file.ts` — the shared
  profile destination and atomic maintenance beneath the Paseo home.
```

Append to Non-obvious Decisions:

```markdown
- [ADR 0009](../adr/0009-opencode-playwright-profile-on-macos.md) — macOS openings use the
  plugin-owned OpenCode Playwright profile and other platforms keep the official profile; Chromium
  runs with `--no-sandbox`, which Playwright passes by default, and the full Chrome for Testing
  build needs `--disable-gpu` for screenshots. WebKit, other browsers, GPU/IOKit access, and nested
  Chromium sandboxes are not covered.
```

Replace the Profile application bullet in `docs/features/index.md` with:

```markdown
- [Profile application](profile-application.md) — applies the official nono OpenCode profile, or
  the plugin's OpenCode Playwright profile on macOS, to Paseo's built-in OpenCode agents, scoped to
  the agent's workspace or requested directory, and bootstraps the official pack with `nono pull`
  when it is missing.
```

- [ ] **Step 3: Correct the README's launch-profile contract**

In `README.md`, replace the opening paragraph with:

```markdown
A [Paseo](https://paseo.sh/) server plugin that runs Paseo's built-in OpenCode agents under
[nono](https://nono.sh/). macOS agents use the plugin's OpenCode Playwright profile, which extends
the official `nolabs-ai/opencode` profile so Playwright's Chromium browsers can register their Mach
services; agents on other platforms use the official profile unchanged.
```

In Effective filesystem access, replace the sentence introducing the prefix and its profile line with:

```markdown
For an opening of a supported provider the plugin adds this launch prefix, where `ROOT` is the
canonical workspace scope, `OPENCODE_RUNTIME_DIRECTORY` is Paseo's canonical OpenCode runtime
directory, and `PROFILE` is the canonical
`<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json` path on macOS or
`nolabs-ai/opencode` on every other platform:
```

```text
<nono> run --silent --profile PROFILE
```

Keep the remaining grant lines unchanged. Add immediately after the prefix block:

```markdown
The macOS profile file is atomically rewritten on every opening and is not added as a launch grant.
If it cannot be written or resolved, the plugin warns once and uses `nolabs-ai/opencode`. Playwright
must run Chromium with `--no-sandbox` (its default); full Chrome for Testing also needs
`--disable-gpu` for screenshots. WebKit and other browsers are not covered.
```

- [ ] **Step 4: Document the manual macOS acceptance procedure**

Append this complete section to `docs/TESTING.md`:

````markdown
## Manual macOS Playwright acceptance

Run this after the automated gate on a macOS host with a desktop session, Docker, nono, and Paseo.
The Linux integration suite cannot prove that Chromium starts under Seatbelt. Install the just-built
artifact and verify the plugin before opening a real agent:

```sh
pnpm build
paseo plugin install "$PWD/dist"
paseo plugin reload nono-paseo
paseo plugin ls
```

For a non-default Paseo home, add `--home <absolute-paseo-home>` to the three Paseo commands. Create
a real agent whose workspace is backed by a Docker volume and whose Docker access is available, then
reopen it after installation so the new profile applies. Run every command below through that
sandboxed OpenCode agent in its workspace, not through an unsandboxed host shell.

Create a throwaway browser fixture in the agent workspace:

```sh
mkdir playwright-acceptance
cd playwright-acceptance
pnpm init
pnpm add -D @playwright/test
pnpm exec playwright install chromium
```

Write `acceptance.mjs`:

```js
import { chromium } from "@playwright/test";

const headed = process.argv[2] === "headed";
const browser = await chromium.launch({
  headless: !headed,
  ...(headed ? { args: ["--disable-gpu"] } : {}),
});
try {
  const page = await browser.newPage();
  await page.setContent("<h1>nono Playwright acceptance</h1>");
  const heading = await page.textContent("h1");
  if (heading !== "nono Playwright acceptance") throw new Error(`unexpected heading: ${heading}`);
  const screenshot = headed ? "headed.png" : "headless.png";
  await page.screenshot({ path: screenshot });
  console.log(`${headed ? "headed" : "headless"} Chromium rendered and wrote ${screenshot}`);
} finally {
  await browser.close();
}
```

Run the default headless case, which includes Playwright's default `--no-sandbox`:

```sh
node acceptance.mjs
test -s headless.png
```

Expected: the command prints `headless Chromium rendered and wrote headless.png` and exits 0. Then
run the headed full-Chromium case with GPU disabled:

```sh
node acceptance.mjs headed
test -s headed.png
```

Expected: it prints `headed Chromium rendered and wrote headed.png` and exits 0. If the headed case
fails or stalls, record the command, error, nono version, and Chromium build in the PR and return to
the user; do not add IOKit, GPU, broader Mach, or other profile permissions.

From the same agent's `playwright-acceptance` directory, prove that its Docker workspace mount still
works by mounting the current workspace subdirectory read-only and reading the fixture manifest:

```sh
docker run --rm -v "$PWD:/workspace:ro" alpine:3.23 cat /workspace/package.json
```

Expected: Docker prints the `package.json` created by `pnpm init`, including `@playwright/test`, and
exits 0. Record the macOS version, nono version, Playwright Chromium build, both browser outputs,
and this Docker output in the PR. Remove the throwaway `playwright-acceptance` directory after the
evidence is captured.
````

- [ ] **Step 5: Run the complete automated repository gate**

Run from the repository root, in order:

```bash
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: every command exits 0. The integration subtest named in Step 1 passes with the real server
still under nono and `nolabs-ai/opencode`; the negative profile-file assertion passes; the existing
real OpenCode turn, missing-pack pull, and Docker workspace mount scenarios all pass. If Docker or
another prerequisite is unavailable, report the exact command and exit code as unavailable/failed;
do not call the gate passed or substitute a narrower run.

- [ ] **Step 6: Perform the real-agent macOS acceptance and capture PR evidence**

Follow `docs/TESTING.md` → `Manual macOS Playwright acceptance` exactly as inserted in Step 4. Confirm
that both screenshots are nonempty and that the read-only Docker workspace mount prints the fixture
manifest. Record the actual versions and outputs in the existing PR for this branch.

Expected: headless Chromium and headed Chromium with `--disable-gpu` both render and screenshot, and
Docker can read the workspace mount. A headed failure blocks completion: preserve the profile rule,
record the cause, and return to the user rather than widening permissions.

- [ ] **Step 7: Inspect and commit the integration and documentation changes**

```bash
git diff --check
git add test/integration/scenarios/nono-server.ts test/integration/profile-application.test.ts docs/ARCHITECTURE.md docs/features/profile-application.md docs/features/index.md docs/TESTING.md README.md
git diff --cached --check
git commit -m "test: cover Linux profile selection and document macOS acceptance (#48)"
```

Expected: only the seven owned files are committed, all feature-map links resolve, no UI artifacts
were introduced, and the PR contains both the automated gate results and real-agent macOS evidence.
