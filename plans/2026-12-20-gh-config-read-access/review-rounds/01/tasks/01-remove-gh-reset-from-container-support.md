# Task 01 — Remove the gh-specific reset from the container support

**Objective:** Delete the `unset GH_CONFIG_DIR XDG_CONFIG_HOME` from the generic integration
container support, after confirming the base image sets neither variable (finding F1, thread U7).

**Dependencies:** None.

**Files:**

- Modify: `test/integration/support/container.ts` (the daemon start command in
  `configureContainer`, about lines 114-125)

**Context:** `configureContainer` starts the daemon with
`unset GH_CONFIG_DIR XDG_CONFIG_HOME && ${materializeHomeCommand()} && …`, with a comment saying
the unset makes the daemon resolve `$HOME/.config/gh` independent of the base image. Nothing in
this repository sets either variable: `test/integration/Dockerfile` has only `ENV HOME`, `ENV PATH`,
and `ENV DOCKER_CONFIG`, and `.withEnvironment` does not set them. The generic container file
should not carry gh specifics.

- [ ] **Step 1: Confirm the base image sets neither variable**

Read the base image reference from the first `FROM ghcr.io/getpaseo/paseo:…` line of
`test/integration/Dockerfile`, then run:

```bash
docker run --rm --entrypoint env "<that image reference>" | grep -E '^(GH_CONFIG_DIR|XDG_CONFIG_HOME)='
```

Expected: no output and exit code 1 (`grep` found nothing). If Docker or the image is unavailable,
report the exact command and exit code as unavailable and stop; do not skip this step.
**If either variable appears, stop, make no edit, and report the value to the controller.** The
finding assumed neither is set.

- [ ] **Step 2: Delete the unset and its comment**

In `configureContainer`, remove these lines:

```ts
      // Clearing both makes the daemon resolve the seeded $HOME/.config/gh exactly as a host
      // login does, independent of the base image. `unset` rather than an empty value because
      // nono rejects an empty XDG_CONFIG_HOME.
      `unset GH_CONFIG_DIR XDG_CONFIG_HOME && ` +
```

so the command string starts with `${materializeHomeCommand()} && ` exactly as it did on `main`:

```ts
      `${materializeHomeCommand()} && ` +
        `mkdir -p "${PASEO_HOME}" && ` +
```

Run `pnpm run format:check`; if Prettier reports layout, run `pnpm run format` and keep only its
changes to this file.

- [ ] **Step 3: Verify**

```bash
git diff main -- test/integration/support/container.ts
```

Expected: no remaining diff for this file against `main`.

```bash
pnpm run typecheck
pnpm run format:check
pnpm build
pnpm test:integration
```

Expected: all pass, including the scenario "a sandboxed agent reads the host GitHub CLI
configuration and cannot change it". If `pnpm test:integration` is unavailable (Docker, kernel,
or artifact), report the exact command and exit code; never substitute another run.

- [ ] **Step 4: Commit**

```bash
git add test/integration/support/container.ts
git commit -m "Keep gh specifics out of the generic integration container support (#32)"
```
