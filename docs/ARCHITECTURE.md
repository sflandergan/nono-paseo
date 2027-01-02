# Architecture

nono-paseo is a server-only Paseo plugin. Its agent lifecycle hooks:

- route launches of supported providers through nono, with the OpenCode Playwright profile on macOS
  and the official `nolabs-ai/opencode` profile elsewhere; and
- mediate those agents' Docker access through a per-agent Docker daemon proxy.

Paseo starts the sandboxed server. Domain vocabulary lives in the [Runtime Security
context](contexts/runtime-security/CONTEXT.md).

## Ownership

- **Paseo:** Workspaces and agent identity, provider selection, the hook, server and process
  lifecycle, plugin enable/disable.
- **nono:** Pack download and installation, profile resolution, pack preparation, OS enforcement.
- **nono-paseo:**
  - **Openings and grants:** selecting the openings of supported providers; the workspace scope, the
    OpenCode runtime directory, git access for linked worktrees (git common directory read-write),
    and read-only access to the GitHub CLI configuration directory.
  - **Prerequisites and profile:** checking prerequisites, including that the official OpenCode pack
    is installed; writing the OpenCode Playwright profile on macOS.
  - **Docker daemon proxy and mounts:** running the per-agent Docker daemon proxy and its Docker
    request policy; determining and serving each agent's Docker workspace mounts.
  - **Docker builder:** creating, starting, idling, and removing each agent's Docker builder;
    writing its buildx builder definition; preparing the agent's Docker client configuration
    directory; serving the host Docker daemon's images as build bases through the Docker image
    mirror.

## Hook boundary

The entrypoint registers:

- `agent.open.before` checks that the official OpenCode pack exists and prepares the profile, then
  opens Docker access, then applies the profile.
- `agent.archive.after` handles Docker access.

The entrypoint's cleanup closes every Docker daemon proxy listener.

## Process and trust boundary

The plugin is trusted code on the daemon host; the sandbox covers only the OpenCode server launched
through the returned prefix and its descendants. Paseo host tools, plugin-defined host operations,
and the rest of Paseo's orchestration are outside it. The user's manual pull of the official
OpenCode pack is trusted host execution outside the sandbox: it can run pack hooks and change
OpenCode configuration (see [ADR 0013](adr/0013-manual-official-pack-pull.md)). The launch never
retries unsandboxed, and beyond the workspace scope and `/tmp` its write grants are the git common
directory of a linked worktree — which lets the agent write the shared git configuration and
hooks that git later runs on the host (an accepted wide permission, see
[ADR 0002](adr/0002-read-only-git-access-for-linked-worktrees.md)) — and the agent's per-agent Docker
client configuration directory and buildx directory. The launch also grants read-only
access to the host's GitHub CLI configuration directory, so the agent can read the user's gh
credential and act as the user on GitHub within that token's scopes, as it can without the plugin
(an accepted exposure, see [ADR 0005](adr/0005-read-only-github-cli-configuration.md)). Paseo owns
enable/disable and reopening, which affect agents opened afterwards.

The Docker daemon proxy is trusted host code with root-equivalent daemon access; its policy is the
only barrier between Docker access and host files. On macOS, Seatbelt already denies connecting to
the raw daemon socket, so the proxy is the only path to Docker. On Linux, nono does not mediate
pathname unix-socket connects by default, so a sandbox whose user can reach the daemon socket can
bypass the proxy; that gap predates Docker access and is out of scope (see
[ADR 0003](adr/0003-docker-access-through-filtering-proxy.md)).

The only host bind mounts an agent may use are Docker workspace mounts;
[ADR 0008](adr/0008-docker-workspace-mounts-through-volume-subpaths.md) records how they are
confined and which risks are accepted.

The Docker builder is a plugin-created container with `seccomp=unconfined` and
`apparmor=unconfined`; a build step that escapes BuildKit lands in that unprivileged container,
and escaping it further needs a kernel
exploit against the Docker host or VM kernel
(see [ADR 0004](adr/0004-buildkit-through-per-agent-docker-builders.md)).

The Docker image mirror runs inside the Docker builder, which is under the agent's control, so the
plugin treats every request from the Docker builder as untrusted. The plugin's commands in the
Docker builder run as its non-root user (uid 1000). Build steps can read any image in the host's
Docker daemon whose name they know through the mirror
(see [ADR 0010](adr/0010-local-build-bases-through-docker-image-mirror.md)).

### OpenCode Playwright profile

- **Location:** `<PASEO_HOME>/nono-paseo/profiles/opencode-playwright.json`. It decides the sandbox
  of later launches, so it lies outside agents' normal write access and no launch grants it.
- **Added permission:** registering the Mach services of Playwright's Chromium and Chrome for
  Testing, and nothing else.
- **Accepted risk:** an agent can claim one of those service names and disrupt a Playwright browser
  outside the sandbox (see [ADR 0009](adr/0009-opencode-playwright-profile-on-macos.md)).

## Source and installable artifact

The plugin has production code under `src/` and corresponding tests under `test/`, with matching
package paths. `dist/` is the npm package: the bundled server entrypoint `index.server.ts`, the
copied manifest `paseo-plugin.json`, a generated `package.json`, `OVERVIEW.md`, `README.md`,
`LICENSE`, and the generated `THIRD-PARTY-NOTICES`. Paseo installs the unpacked package directory.
The build refuses a bundled package without a license file. `src/docker/` holds the shell files
that run inside containers; the build imports them as text and bundles them into the server
entrypoint (see [ADR 0011](adr/0011-ship-container-scripts-in-the-plugin-bundle.md)). Host-provided
`@getpaseo/*` modules are externalized; tests, fixtures, and build tooling are not part of the
artifact.
