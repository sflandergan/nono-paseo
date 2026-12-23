# Testing and Verification

## Gate

For code changes, run these package scripts in order:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run format:check`
4. `pnpm build`
5. `pnpm test:integration`

Documentation-only changes need no application checks.

`pnpm test:integration` runs the built `dist/`, so build first. It also rejects a `dist/` with
unexpected files or an entrypoint older than `src/`. The suite builds a disposable image, installs
the artifact into a disposable daemon, requires the exact plugin to reach `running` after reload and
in the listing, and drives a real sandboxed OpenCode turn against that daemon. Keep plugin
reload/status, real turns, and daemon cleanup on that disposable daemon.

The integration image carries the Docker CLI with its buildx and compose plugins only in
`/usr/local/libexec/docker/cli-plugins`, which the sandbox cannot read, so sandboxed
`docker compose` and `docker buildx` work only through the links in each agent's Docker client
configuration directory, and the daemon runs with
`NONO_PASEO_DOCKER_BUILDER_IDLE_MS=5000` (a test-only override of the Docker builder's
15-minute idle time), so the suite can watch an idle Docker builder stop and start again. The same
value is used on CI. The value exceeds the longest measured gap between builds in the Docker builds
scenario (87 ms), keeping the builder running between builds. The BuildKit scenario pulls
`moby/buildkit` and the `docker/dockerfile` frontend, so it also needs outbound network, and the
Docker builder (rootless, `seccomp=unconfined` and `apparmor=unconfined`) must be able to start on
the host daemon. On Ubuntu 24.04 hosts that requires allowing unprivileged user namespaces
(`kernel.apparmor_restrict_unprivileged_userns=0`, as CI sets on its runner, or an AppArmor profile
granting `userns` to rootlesskit); without it the builder exits at start and builds fail.

The Docker workspace mount scenario uses a Docker volume as its workspace. The suite mounts the
volume into its container at the volume's own mountpoint path on the Docker host, because the host's
Docker daemon opens mount sources, and removes it at the end.

A gate passes only when its commands run and pass. An unavailable command, install, Docker, kernel
enforcement, or artifact is reported as unavailable or failed with the exact command and exit code;
it is never a skip or a substitute run.

## Where tests live

- Unit tests: `test/runtime-security/`
- Integration suite, scenarios, and fixtures: `test/integration/`

## Rules

- Use TDD for behavior changes.
- Test at the lowest layer that observes the behavior; add a higher layer only for a distinct
  composition or runtime boundary.
- Isolate test state and assert observable results, not existence or logger calls.
- Name the triggering situation and expected behavior, not change history or internal labels.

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
