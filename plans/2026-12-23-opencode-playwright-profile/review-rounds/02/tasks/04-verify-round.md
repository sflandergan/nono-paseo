# Task 04: Verify the round

**Objective:** Produce verification results for the round's final commit, including a Playwright run
from a real sandboxed agent on a Mac.

**Reason:** the last recorded gate and Mac run cover `c81736b`, and Task 01 changes how macOS
launches are prepared.

**Files:** none are changed.

**Dependencies:** Tasks 01, 02, and 03 are committed.

## Constraints

- If a check fails, stop and report its command, exit code, and output. Do not change code or
  permissions in this task.
- Do not post to GitHub. Return the results so the user can approve a PR comment.
- An implementer without Docker or a Mac desktop session reports the affected step as not run, and
  the round stays incomplete.

- [ ] **Step 1: Run the complete gate**

```bash
git rev-parse HEAD
git status --short
pnpm run typecheck
pnpm test
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: the five `pnpm` commands exit 0, and `git status` lists no change to a tracked file. The
integration suite passes its missing-pack pull, its Linux launch under `nolabs-ai/opencode`, and its
step that loads the OpenCode Playwright profile with nono.

- [ ] **Step 2: Install the build on a Mac**

Use a disposable Paseo daemon with its own Paseo home, and pass that home to each command:

```bash
paseo plugin install "$PWD/dist" --home <absolute-paseo-home>
paseo plugin reload nono-paseo --home <absolute-paseo-home>
paseo plugin ls --home <absolute-paseo-home>
```

Expected: `nono-paseo` is listed as `running`.

- [ ] **Step 3: Run Playwright headless from a sandboxed agent**

On that daemon, open a new OpenCode agent in an ordinary project directory. The agent, not a host
shell, runs:

```bash
mkdir playwright-acceptance
cd playwright-acceptance
npm init -y
npm install -D @playwright/test
npx playwright install chromium
```

It writes `acceptance.spec.mjs`:

```js
import { expect, test } from "@playwright/test";

test("a page renders and can be captured", async ({ page }) => {
  await page.setContent("<h1>nono Playwright acceptance</h1>");
  await expect(page.locator("h1")).toHaveText("nono Playwright acceptance");
  expect((await page.screenshot()).length).toBeGreaterThan(0);
});
```

Then it runs:

```bash
npx playwright test
```

Expected: `1 passed`. On the host, confirm that the agent's `nono run` process names
`<absolute-paseo-home>/nono-paseo/profiles/opencode-playwright.json` after `--profile`.

- [ ] **Step 4: Report the results**

Report the commit, each gate command's exit code, the unit and integration test counts, the macOS,
nono, Playwright, and Paseo versions, and the Playwright output. Remove `playwright-acceptance`.
There is nothing to commit.
