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
