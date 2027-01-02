# Feature index

- [Profile application](profile-application.md) — applies the official nono OpenCode profile, or
  the plugin's OpenCode Playwright profile on macOS, to Paseo's built-in OpenCode agents, scoped to
  the agent's workspace or requested directory; a missing official OpenCode pack refuses the
  opening, naming the manual `nono pull nolabs-ai/opencode` command.
- [Docker access](docker-access.md) — mediates the Docker use of supported-provider agents through
  a per-agent Docker daemon proxy on a plugin-owned socket, restricting it to the agent's own Docker
  objects with host bind mounts only inside the workspace directory and no privileged containers, and
  exposing the host's compose and buildx Docker CLI plugins through a per-agent Docker client
  configuration directory.
- [Docker builder](docker-builder.md) — runs each agent's BuildKit image builds in a per-agent
  rootless Docker builder, and serves images from the host's Docker daemon as build bases through a
  Docker image mirror in the builder.
