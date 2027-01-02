# Runtime Security

The language for controlling resources and credentials available to coding-agent execution.

## Language

**Agent**:
A Paseo-managed coding worker with a provider and working directory. Its identity can persist
across multiple openings of its runtime.

**Workspace**:
Paseo's grouping of agents and other tools around a working directory. A workspace is not
itself an enforced security boundary.
_Avoid_: Sandbox

**Workspace directory**:
The directory associated with a workspace; for a linked Git worktree, it is that worktree's
directory, not the original checkout or the collection of sibling worktrees.

**Workspace directory identity**:
What tells one workspace directory apart from another put at the same path: its real path and the
device and inode numbers of the directory itself.
_Avoid_: Workspace identity

**Git directory**:
The directory holding one worktree's git state, as reported by `git rev-parse --git-dir`. For a
linked worktree it is a per-worktree directory under the git common directory's `worktrees/`
folder, such as `<main-repository>/.git/worktrees/<name>`. It is not the workspace directory.

**Git common directory**:
The shared git state directory for a repository and its linked worktrees, as reported by
`git rev-parse --git-common-dir`, such as `<main-repository>/.git`. It holds the objects, refs,
and configuration shared by every worktree.

**Shared git history**:
The commits, branches, tags, and their reflogs that a repository and all of its linked worktrees
record into the git common directory.
_Avoid_: Shared metadata, git metadata

**Shared git configuration**:
The settings, hooks, and attributes in the git common directory that decide how git behaves, and
what it runs, for every worktree of a repository.
_Avoid_: Git metadata, repository settings

**Harness**:
The coding-agent runtime that manages model interaction and tool execution, such as OpenCode,
Codex, or Claude Code.

**Supported provider**:
A Paseo agent provider whose launches this plugin sandboxes with nono; currently only OpenCode.
_Avoid_: Covered provider, covered opening

**Sandbox**:
An OS-enforced capability boundary around a launched process and its descendants.
_Avoid_: Workspace isolation when only harness execution is restricted

**Profile**:
A nono policy describing the capabilities available to sandboxed execution, including capabilities
inherited from other policies.

**Official OpenCode pack**:
nono's signed `nolabs-ai/opencode` package, which the user installs and which provides the official
OpenCode profile.
_Avoid_: Official pack, nono pack, when this pack is meant

**Official OpenCode profile**:
The profile that the official OpenCode pack provides.
_Avoid_: Standard profile, default profile

**OpenCode Playwright profile**:
The plugin's macOS-only profile: the official OpenCode profile plus permission to launch
Playwright's Chromium browsers. It does not cover Playwright's WebKit.
_Avoid_: Extended profile, browser profile

**Profile application**:
The association of a nono profile and a validated directory scope — the workspace directory, or
the requested directory for an agent without a workspace — with a harness launch.

**Profile management**:
The selection and maintenance of nono policies and their resource-access rules.

**GitHub CLI configuration directory**:
The host directory where the GitHub CLI (`gh`) keeps its settings and account login, resolved as
`gh` resolves it. Granting it read-only lets the agent use the user's login; it is not credential
protection.
_Avoid_: gh config, GitHub credentials directory

**Credential protection**:
Authentication to approved external systems without exposing real credential material to
the agent.
_Avoid_: Credential mediation

**Docker access**:
An agent's mediated use of the host's Docker daemon from inside its sandbox.
_Avoid_: Docker socket access, Docker-in-sandbox

**Docker daemon proxy**:
The per-agent mediator, outside the sandbox, through which all of an agent's Docker access passes.
_Avoid_: Docker proxy, socket proxy, Docker gateway

**Agent Docker object**:
A container, network, or volume created through an agent's Docker daemon proxy or by the plugin on
the agent's behalf, belonging to that agent across openings until it is archived; an exec instance
belongs to whoever owns its container.
The host-side set of an agent's Docker objects, never labels, decides what the agent may reach.
_Avoid_: Owned object, agent Docker resource, Docker ownership, labelled container

**Docker builder**:
A BuildKit daemon that runs an agent's image builds. Each agent has its own Docker builder, running
in a container the plugin creates on the agent's behalf, which is one of the agent's Agent Docker
objects.
_Avoid_: Builder, buildx container, BuildKit container, agent builder

**Docker image mirror**:
The read-only registry inside an agent's Docker builder that serves images of the host's Docker
daemon as build bases.
_Avoid_: Registry, image cache, relay

**Docker image mirror channel**:
The connection over which an agent's Docker image mirror asks the plugin for an image and learns
whether it is ready to serve. The plugin opens it; it is not an exec connection of the agent.
_Avoid_: Mirror socket, relay connection

**Docker registry host**:
The host, with an optional port, of the registry a Docker image name belongs to, such as `ghcr.io` or
`localhost:5000`; `docker.io` when the name has none.
_Avoid_: Registry, registry URL

**Docker image name**:
The full name of an image in the host's Docker daemon: Docker registry host, repository path, and
tag, such as `docker.io/library/app:latest`. A name can be moved to a different image.
_Avoid_: Image tag, when the full name is meant

**Writable image prefix**:
The beginning of a Docker image name under which a project's agents may build, tag, load, or delete
images. It does not limit which images they may run or read.
_Avoid_: Allowed image prefix, image allowlist

**Docker CLI plugin**:
A host binary, such as `docker-compose` or `docker-buildx`, that the Docker CLI runs as a
subcommand.
_Avoid_: Plugin (alone), CLI extension

**Docker client configuration directory**:
The per-agent directory the sandboxed Docker CLI uses as its configuration, holding links to the
host's compose and buildx Docker CLI plugins. It is not the host's `~/.docker`.
_Avoid_: Docker config, buildx directory

**Docker request policy**:
The default-deny rules by which an agent's Docker daemon proxy judges each Docker request.
_Avoid_: Rules, filter

**Docker policy decision**:
The Docker request policy's outcome for one request: allow, possibly with the request rewritten,
or deny with a reason.
_Avoid_: Decision, policy decision, verdict, handling

**Docker route policy**:
The rules for one Docker API route: which requests it governs, which request fields it accepts,
how it decides, and what happens to the daemon's reply.
_Avoid_: Rule, handler

**Docker field policy**:
The part of a Docker route policy that governs one request field: which Docker objects its value
names, whether the agent may use them, and the value the daemon receives.
_Avoid_: Field rule, check

**Request field**:
A named value in a Docker request: a URL query parameter or a JSON body field.

**Target Docker object**:
The container, network, volume, or exec instance a Docker route acts on, as the client named it in
the request path.
_Avoid_: Object in path, path object

**Docker object reference**:
What a Docker client uses to name a container or network: its name, a short ID, or its full ID.
A name can point to a different object after the one it named is removed.
_Avoid_: Reference, resolution

**Docker object ID**:
The daemon's full identifier for a container or network; ownership is judged and requests are
forwarded by it alone. A volume is identified by its name.
_Avoid_: Short ID, container name

**Default Docker bridge network**:
The daemon's predefined bridge network; every agent may attach its containers to it without
owning it.
_Avoid_: Shared network, predefined network

**Reviewed Docker API version**:
The newest Docker API version the Docker request policy has been checked against.
_Avoid_: Pinned API version, maximum API version

**Host bind mount**:
A container mount whose source is a host filesystem path.
_Avoid_: Volume, when a host path is meant

**Docker workspace mount**:
A host bind mount whose source is the agent's workspace directory or a path inside it; the only
kind of host bind mount an agent may use.
_Avoid_: Workspace mount, project mount

**Docker workspace volume**:
The per-agent Docker volume, created by the plugin, that stands for the agent's workspace directory
and through which its Docker workspace mounts are served. The agent cannot name it.
_Avoid_: Workspace volume, grant volume
