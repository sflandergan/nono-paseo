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
- Consumes: production `prepareOpenCodeProfile`, profile-aware launch construction, and same-profile mount checks; existing `containerPathExists(container, path): Promise<boolean>` and `PASEO_HOME` integration helpers.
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
    "an OpenCode agent on Linux runs under the official OpenCode profile and no OpenCode Playwright profile is written",
    () => scenarioNonoServer(t, environment, agent, marker),
  );
```

Do not change the scenario ordering, disposable daemon, real sandboxed turn, or any Docker scenario.

- [ ] **Step 2: Update architecture and the compact feature maps**

In `docs/ARCHITECTURE.md`, replace the opening paragraph with:

```markdown
nono-paseo is a server-only Paseo plugin. Its agent lifecycle hooks:

- route launches of supported providers through nono, with the OpenCode Playwright profile on macOS
  and the official `nolabs-ai/opencode` profile elsewhere; and
- mediate those agents' Docker access through a per-agent Docker daemon proxy.

Paseo starts the sandboxed server. Domain vocabulary lives in the [Runtime Security
context](contexts/runtime-security/CONTEXT.md).
```

In the Ownership section's **nono-paseo** bullet, insert after `pulling the missing official pack once;`:

```markdown
writing the OpenCode Playwright profile on macOS;
```

At the end of the Process and trust boundary section, append:

```markdown
### OpenCode Playwright profile

- **Location:** `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`. It decides the sandbox
  of later launches, so it lies outside agents' normal write access and no launch grants it.
- **Added permission:** registering the Mach services of Playwright's Chromium and Chrome for
  Testing, and nothing else.
- **Accepted risk:** an agent can claim one of those service names and disrupt a Playwright browser
  outside the sandbox (see [ADR 0009](adr/0009-opencode-playwright-profile-on-macos.md)).
```

In `docs/features/profile-application.md`, replace the text between the title and `## Main Packages and Entry Points` with:

```markdown
Profile application launches supported providers through nono with a profile and a validated
directory scope.

## Profile

- **macOS:** the OpenCode Playwright profile, rewritten on every opening at
  `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`.
- **Other platforms:** the official OpenCode profile; no profile file is written.
- **Official pack:** always checked, and pulled once when missing, because both profiles need it.
- **Docker workspace mounts:** judged by the denied paths of the profile the agent runs with.

Browser tests on macOS have two requirements:

- Chromium runs with `--no-sandbox`, which Playwright passes by default.
- The full Chrome for Testing build needs `--disable-gpu` for screenshots.

## Filesystem grants

- **Scope:** read-write access to the workspace directory, or to the requested directory for an
  agent without a workspace.
- **OpenCode runtime directory:** read-only.
- **Git common directory:** read-write, for a linked worktree whose git directory links back to the
  workspace. The agent can therefore rewrite the shared git configuration and plant hooks that git
  later runs on the host.
- **Git directory without a `commondir` file:** read-only.
- **GitHub CLI configuration directory:** read-only when it lies outside the scope, so sandboxed
  `gh` can use the user's login.

## Failures

- **The profile file cannot be written or resolved:** one warning, and the launch uses the official
  OpenCode profile.
- **The Paseo home is missing or invalid:** the opening is refused.
- **nono rejects the profile:** the launch fails and is never retried unsandboxed.
- **Git or GitHub CLI discovery fails:** nothing is granted and the launch continues.

## Ownership

- **Paseo:** workspace and agent lifecycle.
- **nono:** profile resolution and OS enforcement.
- **This plugin:** which openings are sandboxed, their profile, and their launch arguments.

```

In that map's Main Packages and Entry Points section, add:

```markdown
- `src/runtime-security/profile-application/prepare-opencode-profile.ts` — chooses the profile
  for the platform, writes it on macOS, and falls back to the official profile.
- `src/runtime-security/profile-application/opencode-playwright-profile-file.ts` — the profile
  file's location and writing.
```

Append to Non-obvious Decisions:

```markdown
- [ADR 0009](../adr/0009-opencode-playwright-profile-on-macos.md) — macOS launches use a
  plugin-owned profile so Playwright's Chromium browsers can start; WebKit, other browsers, and GPU
  access are not covered.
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
On macOS:

- The plugin rewrites the profile file on every opening and does not grant the agent access to it.
- If the file cannot be written, the plugin logs a warning and uses `nolabs-ai/opencode`.
- Playwright must run Chromium with `--no-sandbox`, its default. The full Chrome for Testing build
  also needs `--disable-gpu` for screenshots.
- WebKit and other browsers are not covered.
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

For a non-default Paseo home, add `--home <absolute-paseo-home>` to the three Paseo commands.

Open a real OpenCode agent, with Docker access, in an ordinary project directory on the Mac. Open it
after the installation, so the new profile applies. The agent runs every command below in its
workspace; do not run them in a host shell.

### Set up

The commands use npm because the sandbox cannot write pnpm's default store.

```sh
mkdir playwright-acceptance
cd playwright-acceptance
npm init -y
npm install -D @playwright/test
npx playwright install chromium
```

Write `acceptance.spec.mjs`:

```js
import { expect, test } from "@playwright/test";

test("a page renders and can be captured", async ({ page }) => {
  await page.setContent("<h1>nono Playwright acceptance</h1>");
  await expect(page.locator("h1")).toHaveText("nono Playwright acceptance");
  expect((await page.screenshot()).length).toBeGreaterThan(0);
});
```

Write `headed.config.mjs`:

```js
import { defineConfig } from "@playwright/test";

export default defineConfig({
  use: { headless: false, launchOptions: { args: ["--disable-gpu"] } },
});
```

### Checks

1. Headless, with Playwright's default settings:

   ```sh
   npx playwright test
   ```

   Expected: `1 passed`.

2. Headed, with the GPU disabled:

   ```sh
   npx playwright test --config headed.config.mjs
   ```

   Expected: a browser window opens and the command prints `1 passed`. If it fails or stalls, record
   the error in the PR and return to the user. Do not add permissions to the profile.

3. A read-only Docker workspace mount:

   ```sh
   docker run --rm -v "$PWD:/workspace:ro" alpine:3.23 cat /workspace/package.json
   ```

   Expected: Docker prints the `package.json`, including `@playwright/test`.

### Record

Add the macOS, nono, and Playwright versions and the output of all three checks to the PR. Then
remove `playwright-acceptance`.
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
that both Playwright runs report `1 passed` and that the Docker workspace mount prints the fixture's
`package.json`. Record the actual versions and outputs in the existing PR for this branch.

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
