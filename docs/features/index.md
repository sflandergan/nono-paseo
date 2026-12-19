# Feature index

- [Profile application](profile-application.md) — applies the official nono OpenCode profile to
  Paseo's built-in OpenCode agents, scoped to the agent's workspace or requested directory, and
  bootstraps the official pack with `nono pull` when it is missing.
- [Docker access](docker-access.md) — mediates the Docker use of supported-provider agents through
  a per-agent filtering proxy on a plugin-owned socket, restricting it to the agent's own Docker
  objects with no host bind mounts or privileged containers, and running BuildKit builds in a
  per-agent rootless Docker builder.
