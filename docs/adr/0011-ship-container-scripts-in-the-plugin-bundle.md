# ADR 0011 — Ship the Docker builder's scripts in the plugin bundle

Status: Accepted 2026-12-25.

## Context

The Docker image mirror (ADR 0010) consists of shell scripts that run inside the Docker builder, a
container of the pinned `moby/buildkit` image. Two questions follow: how the scripts reach the container,
and how the plugin gets their text.

The plugin runs on users' machines. Its code is bundled twice: this repository's build writes
`dist/index.server.ts`, and Paseo compiles that entrypoint into its own bundle. `dist/` contains only the
entrypoint and the manifest. The unit tests run the TypeScript sources directly with Node.

## Decision

The scripts are ordinary shell files under `src/docker/`, outside the TypeScript code. They contain no
placeholders; shared values reach them as environment variables.

**Into the container:** the plugin passes the scripts' text in the command of the container it creates,
`sh -c "<start script>"`. At every container start, the start script writes the other scripts to files.

**Into the plugin:** TypeScript imports the files with `with { type: "text" }`, and esbuild puts their
text into the bundle.

Rejected alternatives for the container:

- **A custom Docker builder image:** has to be published for every architecture, secured, and rebuilt
  with every BuildKit update. Building it on the user's machine adds a slow step that can fail.
- **A mounted file:** the path has to exist where the Docker daemon runs, which depends on file sharing
  in Docker Desktop and fails with a daemon in another container. ADR 0004 also excludes host mounts for
  the Docker builder.

Rejected alternatives for the plugin:

- **Reading the files at runtime with `readFileSync` and `import.meta.url`:** needs no Node flag, but the
  files must be copied into `dist/` and still be found from Paseo's own bundle. Paseo's plugin guide does
  not say where that bundle runs or whether other files stay beside it, and this was not tested. A
  failure would appear only on a user's machine.
- **Template strings in TypeScript:** need a second level of escaping and cannot be checked with shell
  tools.

## Consequences

- The scripts always match the plugin version. A changed script changes the start command, so existing
  Docker builders are replaced and lose their build cache.
- `docker inspect` of a Docker builder shows a long command.
- Text imports are experimental in Node 26, so unit tests need `--experimental-import-text`, which
  `pnpm test` sets. The built plugin contains plain text and needs no flag. If Node changes the feature,
  only the test setup is affected.
- A custom image becomes the better choice when the mirror needs a real HTTP server or clearly more
  scripts than its first six.
