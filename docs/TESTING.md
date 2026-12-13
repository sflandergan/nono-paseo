# Testing and Verification

## Gate

For code changes, run these package scripts in order:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm build`
4. `pnpm test:integration`

Documentation-only changes need no application checks.

`pnpm test:integration` runs the built `dist/`, so build first. It also rejects a `dist/` with
unexpected files or an entrypoint older than `src/`. The suite builds a disposable image, installs
the artifact into a disposable daemon, requires the exact plugin to reach `running` after reload and
in the listing, and drives a real sandboxed OpenCode turn against that daemon. Keep plugin
reload/status, real turns, and daemon cleanup on that disposable daemon.

A gate passes only when its commands run and pass. An unavailable command, install, Docker, kernel
enforcement, or artifact is reported as unavailable or failed with the exact command and exit code;
it is never a skip or a substitute run.

## Where tests live

- Unit tests: `test/runtime-security/profile-application/`
- Unit tests: `test/runtime-security/container-access/`
- Integration suite, scenarios, and fixtures: `test/integration/`

## Rules

- Use TDD for behavior changes.
- Test at the lowest layer that observes the behavior; add a higher layer only for a distinct
  composition or runtime boundary.
- Isolate test state and assert observable results, not existence or logger calls.
- Name the triggering situation and expected behavior, not change history or internal labels.

## Manual macOS Docker check

The integration suite runs the Paseo daemon in a Linux container and needs a host Docker socket
that its group can write (Docker Desktop and a default Linux engine both qualify). On macOS with
Docker Desktop, verify Docker access by hand once per release:

1. In a covered agent, `docker ps` works through the proxy.
2. In the same agent, connecting to the raw daemon socket fails:
   `DOCKER_HOST=unix:///var/run/docker.sock docker ps` reports a permission error (Seatbelt
   denies the connect), proving the proxy is the only path.
3. In the same agent, a legacy `docker build` of a two-line Dockerfile succeeds.
4. In the same agent, a Testcontainers-style session succeeds: pull an image, create a container
   with a published port, exec into it, read its logs, copy a file in with `docker cp`, and remove
   it. A suite that bind-mounts a host directory into its containers (such as this repository's
   `pnpm test:integration`) is refused by design.
