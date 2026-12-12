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

**Git directory**:
The directory holding one worktree's git state, as reported by `git rev-parse --git-dir`. For a
linked worktree it is a per-worktree directory under the git common directory's `worktrees/`
folder, such as `<main-repository>/.git/worktrees/<name>`. It is not the workspace directory.

**Git common directory**:
The shared git state directory for a repository and its linked worktrees, as reported by
`git rev-parse --git-common-dir`, such as `<main-repository>/.git`. It holds the objects, refs,
and configuration shared by every worktree.

**Harness**:
The coding-agent runtime that manages model interaction and tool execution, such as OpenCode,
Codex, or Claude Code.

**Sandbox**:
An OS-enforced capability boundary around a launched process and its descendants.
_Avoid_: Workspace isolation when only harness execution is restricted

**Profile**:
A nono policy describing the capabilities available to sandboxed execution, including capabilities
inherited from other policies.

**Profile application**:
The association of a nono profile and a validated directory scope — the workspace directory, or
the requested directory for an agent without a workspace — with a harness launch.

**Profile management**:
The selection and maintenance of nono policies and their resource-access rules.

**Credential protection**:
Authentication to approved external systems without exposing real credential material to
the agent.
_Avoid_: Credential mediation

**Docker access**:
An agent's mediated use of the host's Docker daemon from inside its sandbox.
_Avoid_: Docker socket access, Docker-in-sandbox

**Docker proxy**:
The per-agent mediator, outside the sandbox, through which all of an agent's Docker access passes.
_Avoid_: Socket proxy, Docker gateway

**Owned object**:
A container, exec, network, or volume created through an agent's Docker proxy; it belongs to that
agent across openings until the agent is archived.
_Avoid_: Labelled container, agent container

**Host bind mount**:
A container mount whose source is a host filesystem path.
_Avoid_: Volume, when a host path is meant
