# ADR 0010 — Serve local build bases through a Docker image mirror in the Docker builder

Status: Accepted 2026-12-24.

## Context

Issue #52: a build that is `FROM` an image the agent built earlier fails. ADR 0004 gives each agent its
own Docker builder, which resolves `FROM` only through registries, while built images are loaded into
the daemon's image store. The Docker builder has no access to the daemon, and the daemon does not speak
the registry protocol that BuildKit pulls with.

## Decision

Each Docker builder runs a Docker image mirror: a read-only registry on the container's loopback
address, configured as BuildKit's mirror for `docker.io` and for every other registry host among the
daemon's image names. When BuildKit asks for an image, the mirror asks the plugin over an exec channel
the plugin opened. The plugin copies the image from the daemon into the Docker builder if the daemon has
that name; otherwise the mirror answers 404 and BuildKit asks the image's registry.

Every image in the daemon is served, not only images the agent built. The daemon has one set of image
names for the host and all agents, and an agent can already read and change every image through its
Docker daemon proxy, so separating images per agent would protect nothing and would fail a build when
someone else rebuilds the same name.

The mirror, the channel, and the copies run as the Docker builder's non-root user.

Rejected alternatives:

- **Serving only images the agent built, loaded, or tagged:** needs a record of images taken from the
  daemon's replies. Its one benefit is that a stale local copy of a public image does not win over the
  registry.
- **The daemon's own BuildKit:** reverses ADR 0004.
- **A Docker socket in the Docker builder:** the real socket gives build steps root-equivalent access
  to the host; the agent's proxy socket would need a host mount, which ADR 0004 excludes.
- **A registry on a host port:** needs authentication and depends on host networking and firewalls.
- **A registry container per agent:** adds a second image and lifecycle.
- **Copying every image when it is loaded:** slows every load and stores images no build uses as a
  base.

## Consequences

- Builds can use every daemon image as a base without changing build scripts.
- BuildKit asks a mirror before the registry even with `--pull`, so a local copy of a public image is used
  until `docker pull` refreshes it.
- Code run by a build step can read any daemon image whose name it knows, as code the agent runs directly
  already can.
- Trusted plugin code reads requests from a container the agent controls, so it validates each name
  before it asks the daemon.
- An image used as a base is stored a second time, in the Docker builder.
- BuildKit has no wildcard mirror and reads its configuration only at start, so the first image on a
  new registry host restarts the Docker builder before the next build. The restart waits until no
  build is running.
- Existing Docker builders are replaced once and lose their build cache.
