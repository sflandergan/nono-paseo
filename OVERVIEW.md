# nono-paseo

## Purpose

nono-paseo runs Paseo's built-in OpenCode provider under [nono](https://nono.sh/), with filtered
Docker access per agent and Playwright Chromium support on macOS. Only Paseo's built-in OpenCode
provider is supported.

## Prerequisites

- `nono` on the Paseo daemon host, on the Paseo daemon's `PATH`; the plugin resolves it there.
- An OpenCode binary on the daemon host, available to Paseo's built-in OpenCode provider.
- Docker is optional: without a usable socket the agent still opens, without Docker access.

## Automatic pack pull

On the first launch of a supported provider where the official `nolabs-ai/opencode` pack is
missing, the plugin runs `nono pull nolabs-ai/opencode`. It downloads the signed official pack.
Installing and preparing it can run pack hooks and change the user's OpenCode configuration.
Running the command beforehand avoids the automatic pull.

## Effective access

- **Profile:** the official OpenCode profile (`nolabs-ai/opencode`) with its own grants. On macOS,
  the plugin's OpenCode Playwright profile extends it so that Playwright's Chromium browsers can
  start; an agent can claim one of their service names and disrupt a Playwright browser outside the
  sandbox. WebKit and other browsers are not covered.
- **Files:** the workspace directory and `/tmp` read-write, where `/tmp` is shared between agents;
  the OpenCode runtime directory read-only.
- **Linked worktrees:** write access to the git common directory. The agent can change or damage
  shared git history, and later host git runs the shared git configuration and hooks it wrote.
- **GitHub:** the host's GitHub CLI configuration directory read-only; the agent can read the `gh`
  credential and act within its scopes.
- **Docker:** access through the per-agent Docker daemon proxy, confined to the agent's own Docker
  objects and Docker workspace mounts; read-write access to the agent's Docker client configuration
  directory and buildx directory; image builds can read any image in the host's Docker daemon whose
  name they know.

## Limitations

- On Linux, a sandbox whose user can reach the raw Docker socket can bypass the proxy
  ([#21](https://github.com/sflandergan/nono-paseo/issues/21)).
- Credentials reachable through the workspace, `/tmp`, pack grants, or the process environment stay
  readable ([#6](https://github.com/sflandergan/nono-paseo/issues/6),
  [#33](https://github.com/sflandergan/nono-paseo/issues/33)).
- Paseo's own host tools run outside the sandbox; the sandbox covers the launched OpenCode server
  and its descendants only.
