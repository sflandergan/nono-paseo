# ADR Index

Architecture decisions are recorded as ADRs under `docs/adr/`.

| Number | Title | Status | Path |
|---|---|---|---|
| 0001 | Automatically bootstrap the missing official OpenCode pack | replaced by [0013](0013-manual-official-pack-pull.md) | deleted |
| 0002 | Grant git access for linked worktrees | Accepted | [0002-read-only-git-access-for-linked-worktrees.md](0002-read-only-git-access-for-linked-worktrees.md) |
| 0003 | Mediate Docker access through a per-agent filtering proxy | Accepted | [0003-docker-access-through-filtering-proxy.md](0003-docker-access-through-filtering-proxy.md) |
| 0004 | Support BuildKit through per-agent rootless Docker builders | Accepted | [0004-buildkit-through-per-agent-docker-builders.md](0004-buildkit-through-per-agent-docker-builders.md) |
| 0005 | Grant read-only access to the host's GitHub CLI configuration | Accepted | [0005-read-only-github-cli-configuration.md](0005-read-only-github-cli-configuration.md) |
| 0006 | Provision the Docker builder on the first container list as well as the first inspect | Accepted | [0006-provision-docker-builder-on-container-list.md](0006-provision-docker-builder-on-container-list.md) |
| 0007 | Expose the host's compose and buildx Docker CLI plugins through a per-agent Docker client configuration directory | Accepted | [0007-docker-cli-plugins-through-per-agent-client-configuration.md](0007-docker-cli-plugins-through-per-agent-client-configuration.md) |
| 0008 | Serve Docker workspace mounts through volume subpaths | Accepted | [0008-docker-workspace-mounts-through-volume-subpaths.md](0008-docker-workspace-mounts-through-volume-subpaths.md) |
| 0009 | Apply an OpenCode Playwright profile on macOS | Accepted | [0009-opencode-playwright-profile-on-macos.md](0009-opencode-playwright-profile-on-macos.md) |
| 0010 | Serve local build bases through a Docker image mirror in the Docker builder | Accepted | [0010-local-build-bases-through-docker-image-mirror.md](0010-local-build-bases-through-docker-image-mirror.md) |
| 0011 | Ship the Docker builder's scripts in the plugin bundle | Accepted | [0011-ship-container-scripts-in-the-plugin-bundle.md](0011-ship-container-scripts-in-the-plugin-bundle.md) |
| 0012 | Release through npm with staged, manually approved versions | Accepted | [0012-staged-npm-releases.md](0012-staged-npm-releases.md) |
| 0013 | Require the user to pull the official OpenCode pack | Accepted | [0013-manual-official-pack-pull.md](0013-manual-official-pack-pull.md) |
