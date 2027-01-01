# Image write protection

Issue: [#62](https://github.com/sflandergan/nono-paseo/issues/62). Published ports, reported in the
same issue, are tracked in [#69](https://github.com/sflandergan/nono-paseo/issues/69).

## Problem

The Docker request policy does not restrict image routes. A sandboxed agent can move any Docker
image name in the host's Docker daemon to an image it built. When the host later starts that name,
the agent's code runs outside the sandbox as the user of the Docker daemon. An agent can also delete
any image.

## Goal

A user can limit, per project, the Docker image names its agents may write, without breaking builds
in projects that have not been configured.

*Writing* an image name means building, tagging, loading, or deleting an image under it. Pulling
counts as writing only for registries on the host itself.

## Non-goals

- Restricting which images agents run, inspect, save, or use as build bases.
- A record of which agent created an image, or separation between agents of one project.
- A default for all projects.
- Pushes to remote registries. The proxy already refuses `docker push`; `buildx --push` goes from
  the Docker builder to the registry and never touches the host's image names.
- Published ports (#69) and switching Docker access off per project (#19).

## Setting

- A Paseo settings screen lists the projects and lets the user add and remove each project's
  writable image prefixes. It is the plugin's first client contribution.
- The values are one host-scoped Paseo settings document, registered by the server entrypoint.
  Paseo stores it outside every sandbox grant. Nothing in the workspace can change it.
- Entries are keyed by the project's root path as Paseo reports it, so removing and re-adding a
  project keeps its protection. Moving a project to another path does not.
- A project with at least one prefix is **protected**. A project with none behaves as before this
  feature. The screen says so beside an empty list, and that removing the last prefix turns
  protection off.
- A change applies to the next request of running agents.

### Prefix format

- A prefix is stored in full form. Without a Docker registry host it belongs to Docker Hub:
  `myapp` becomes `docker.io/library/myapp`, and `me/app` becomes `docker.io/me/app`. The screen
  shows the full form.
- The first component is a registry host under the same rule as `parseDockerImageName`.
- A name matches when its full form starts with the prefix, character by character. `myapp` also
  matches `myapp-web:dev`; `myapp:` matches only the repository `myapp`.
- A prefix containing a registry host must include the slash after it, so `ghcr.io/` is valid and
  matches that registry only.
- Empty prefixes, prefixes with a digest, and prefixes that cannot begin a valid Docker image name
  are rejected on entry. Broad prefixes such as `docker.io/` are accepted.

| Prefix | Matches | Does not match |
|---|---|---|
| `myapp` | `myapp:dev`, `myapp-web:dev` | `ghcr.io/me/myapp:dev` |
| `ghcr.io/me/` | `ghcr.io/me/myapp:dev` | `ghcr.io/other/myapp:dev` |
| `localhost/myapp` | `localhost/myapp:dev` | `myapp:dev` |

### Worktree names

Compose names built images `<project directory>-<service>`. In a protected project, an agent whose
workspace is a linked worktree may therefore also write names starting with
`docker.io/library/<name>-`, where `<name>` is the workspace directory's name normalised as Compose
does: lower case, only `a-z`, `0-9`, `_`, and `-`, without leading `_` or `-`. An empty result adds
no prefix. Whether the workspace is a linked worktree comes from Paseo, not from files the agent can
change. The main checkout gets no such prefix, because the user's own Compose images carry it.

A Compose file in a subdirectory uses that subdirectory's name and needs a configured prefix.

## Policy in protected projects

| Operation | Rule |
|---|---|
| Tag (`/images/{image}/tag`) | The target name must be writable. The source is unrestricted. |
| Legacy build (`/build`) | Every `t` value must be writable. A build without `t` is allowed. |
| Load (`/images/load`) | Every name in the archive must be writable. An archive without names is allowed. |
| Delete (`DELETE /images/{image}`) | See below. |
| Pull (`/images/create`) | Allowed, unless the registry host is `localhost`, `host.docker.internal`, or a loopback address; then the name must be writable. A pull by digest moves no name and is allowed. |
| All other image routes | Unchanged. |

A name that cannot be parsed is refused. Allowed names are forwarded in their full form, so the
daemon acts on the name that was checked.

**Delete.** The proxy looks the reference up in the daemon.

- If it is one of the image's names, that name must be writable, and the full name is forwarded.
- Otherwise (ID, short ID, or digest), every name of the image must be writable, and the full ID is
  forwarded.
- An image without names may be deleted, except one that still has a repository digest (pulled by
  digest), which is refused.
- An unknown image is forwarded, so the daemon answers 404 as today.

This also applies to images an agent pulled itself.

### Load check

`docker buildx build --load`, `docker build`, Compose builds, and bake all reach the daemon through
`/images/load`, with the names inside a tar archive. The proxy checks the archive while streaming it:

1. Entries are forwarded as they arrive, except those that carry names: `manifest.json`,
   `repositories`, and `index.json` at the archive root. Each is held back, parsed, and forwarded
   only when all its names are writable.
2. Names are read from `RepoTags` in `manifest.json`, the keys in `repositories`, and the
   `io.containerd.image.name` and `org.opencontainers.image.ref.name` annotations of the manifests in
   `index.json`. When both annotations are present, the first is the name and the second is its tag.
3. The archive is refused when it could be read differently by the daemon: a name-carrying entry
   that is a link, repeated, oversized, or not strict JSON; a path that reaches one of these files by
   another spelling; an unsupported or malformed tar header; or data after the end of the archive.
4. gzip and zstd archives are unpacked before the check and forwarded unpacked. Other compression is
   refused.
5. On refusal the proxy ends the daemon request, reads and discards the rest of the upload, and then
   answers, so the client shows the reason instead of a broken connection.

A refusal may come after a long build. That is accepted.

If a supported daemon keeps a name from an upload that was cut off, the proxy instead saves the
archive to a private temporary file, checks it, and forwards it only when it passes.

## Errors

- A refusal is a 403 that names the image, the writable prefixes, and the settings screen.
- When the settings or the agent's project cannot be read, or the settings are invalid, image writes
  are refused with that reason and a warning is logged. The agent still opens, and other Docker
  access keeps working.
- An agent without a workspace or project is treated as unconfigured.

## Architecture

- **Settings definition:** shared by server and client, with the schema and prefix validation.
- **Writable image prefix:** a value object beside `docker-image-name.ts`, sharing its name rules.
- **Writable image names of an agent:** combines its project's prefixes with its worktree prefix and
  answers whether a name is writable. It is resolved per request from the current settings; the
  agent's project and worktree are determined when Paseo opens it.
- **Image route policies:** the tag, build, delete, and pull rules, in the existing
  `request-policy/route-policies/image-route-policies.ts` pattern. The delete lookup belongs to the
  proxy's resolution step, as for containers and networks.
- **Image archive check:** an infrastructure tar reader, and the domain rule for the names in an
  image archive. The request relay uses it for the load route only when the project is protected;
  otherwise the upload is piped as today.
- **Packaging:** the build and the npm package gain a client entrypoint.

The plugin's own image operations, such as pulling the Docker builder image and the Docker image
mirror, do not pass through the policy and are unchanged.

## UI Design

ui-design: required

The settings screen covers: choosing a project, adding and removing prefixes, the full form of each
prefix, the unprotected state, validation errors, and loading, save failure, and invalid stored
settings.

## Testing

Unit tests:

- prefix parsing and matching, including registry hosts and the Docker Hub default;
- worktree name normalisation, and no worktree prefix in the main checkout;
- every row of the policy table, for protected and unprotected projects;
- deletion by name, ID, short ID, and digest, with one and several names;
- hostile archives for every case in the load check, and names split across stream chunks;
- unreadable settings, and a settings change between two requests of one agent.

Docker integration suite, in a protected project:

- `docker buildx build --load`, Compose build, and bake succeed for writable names and show the
  refusal for others, leaving the existing image unchanged;
- the tag, build, and delete attacks from #62 are refused;
- a cut-off upload leaves no name behind, on both the classic and the containerd image store;
- existing scenarios still pass in an unconfigured project.

Podman is checked manually with the reproduction from #62 and a cut-off upload, and the result is
recorded in the pull request.

## Documentation

- A new ADR records writable image prefixes and the rejected alternatives: first claim with an
  ownership record, private names per agent, and configuration in the repository. It supersedes ADR
  0010's reasoning that separating images protects nothing; every image stays usable as a build base.
- README, OVERVIEW, `docs/ARCHITECTURE.md` (the plugin is no longer server-only), and
  `docs/features/docker-access.md` describe the setting and the accepted risks.

## Accepted risks

- Projects without prefixes stay open to the attack in #62.
- Agents can read every image in the host's Docker daemon, including secrets in it.
- Agents of one project can overwrite each other's images, and host images under a writable prefix.
- A pull can move a name to the registry's current image.
- A legacy build can pull its `FROM` images, including from a registry on the host itself, because
  the proxy does not read Dockerfiles. This can move only names of that registry.

## Rollout

No migration. Updating changes nothing until a user adds a prefix. Release notes recommend
configuring projects whose agents use Docker.

## Open questions

None.
