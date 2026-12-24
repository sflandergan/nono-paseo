# Feature index

- [Profile application](profile-application.md) — applies the official nono OpenCode profile, or
  the plugin's OpenCode Playwright profile on macOS, to Paseo's built-in OpenCode agents, scoped to
  the agent's workspace or requested directory, and bootstraps the official pack with `nono pull`
  when it is missing.
- [Docker access](docker-access.md) — mediates the Docker use of supported-provider agents through
  a per-agent Docker daemon proxy on a plugin-owned socket, restricting it to the agent's own Docker
  objects with host bind mounts only inside the workspace directory and no privileged containers,
  running BuildKit builds in a per-agent rootless Docker builder, and exposing the host's compose
  and buildx Docker CLI plugins through a per-agent Docker client configuration directory.
