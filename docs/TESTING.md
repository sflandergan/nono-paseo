# Testing and Verification

## Gate

For code changes, run these package scripts in order:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run format:check`
4. `pnpm build`
5. `pnpm test:integration`

Documentation-only changes need no application checks.

`pnpm test:integration` installs the unpacked npm tarball, so build first: `pnpm build &&
pnpm test:integration` packs `dist/` locally when `NONO_PASEO_PACKAGE_DIR` is unset. The suite
requires the package to contain only the seven expected files and rejects unexpected files, a
stale `dist/`, and an entrypoint that differs from `dist/`. The suite builds a disposable image,
installs the artifact into a disposable daemon, requires the exact plugin to reach `running` after
reload and in the listing, and drives a real sandboxed OpenCode turn against that daemon. Keep
plugin reload/status, real turns, and daemon cleanup on that disposable daemon. CI packs the
package once, points the suite at the unpacked copy, and uploads that tarball on release runs.

Installing through `npm:` and the macOS staged-tarball check stay outside the gate and are done by
hand.

Running one unit test file whose code imports a shell file as text needs
`node --experimental-import-text --test <file>`; `pnpm test` sets that flag.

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
- Build and release tooling tests: `test/packaging/`
- Integration suite, scenarios, and fixtures: `test/integration/`

## Rules

- Use TDD for behavior changes.
- Test at the lowest layer that observes the behavior; add a higher layer only for a distinct
  composition or runtime boundary.
- Isolate test state and assert observable results, not existence or logger calls.
- Name the triggering situation and expected behavior, not change history or internal labels.
