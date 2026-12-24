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
agent's Agent Docker images. When BuildKit asks for an image, the mirror
asks the plugin over an exec channel the plugin opened. The plugin copies the image from the daemon
into the Docker builder if it is one of the agent's Agent Docker images; otherwise the mirror answers
404 and BuildKit asks the image's registry.

Only Agent Docker images are served, because BuildKit asks a mirror before the registry even with
`--pull`: serving every daemon image would let a stale local copy of a public image win.

The mirror, the channel, and the copies run as the Docker builder's non-root user.

Rejected alternatives:

- **The daemon's own BuildKit:** reverses ADR 0004.
- **A Docker socket in the Docker builder:** the real socket gives build steps root-equivalent access
  to the host; the agent's proxy socket would need a host mount, which ADR 0004 excludes.
- **A registry on a host port:** needs authentication and depends on host networking and firewalls.
- **A registry container per agent:** adds a second image and lifecycle.
- **Copying every image when it is loaded:** slows every load and stores images no build uses as a
  base.

## Consequences

- Sequential builds can use the agent's own images as bases without changing build scripts.
- Trusted plugin code reads requests from a container the agent controls, so it validates each name
  and checks it against its own records.
- An image used as a base is stored a second time, in the Docker builder.
- BuildKit has no wildcard mirror and reads its configuration only at start, so the first image on a
  new registry host restarts the Docker builder before the next build. The restart waits until no
  build is running.
- Existing Docker builders are replaced once and lose their build cache.
