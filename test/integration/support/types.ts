import type {
  PaseoAgentHandle,
  PaseoClient,
  PaseoWorkspaceHandle,
} from "@getpaseo/client";
import type { StartedTestContainer } from "testcontainers";

export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface SetupResult {
  readonly worktree: string;
  readonly source: string;
  readonly sibling: string;
  readonly insideToken: string;
  readonly deniedHome: string;
  readonly deniedSibling: string;
  readonly deniedHomeToken: string;
  readonly deniedSiblingToken: string;
  readonly homeLink: string;
  readonly tmpLink: string;
  readonly unconfined: {
    readonly homeReadable: boolean;
    readonly homeWritable: boolean;
    readonly homeRestored: boolean;
    readonly siblingReadable: boolean;
    readonly siblingWritable: boolean;
    readonly siblingRestored: boolean;
  };
}

export interface DeniedReadOutputs {
  readonly home: string;
  readonly sibling: string;
  readonly link: string;
  readonly tmp: string;
}

export interface DeniedNewFileTargets {
  readonly home: string;
  readonly sibling: string;
}

export interface DeniedFixtureSnapshot {
  readonly home: Buffer;
  readonly sibling: Buffer;
}

export interface ParentProcess {
  readonly pid: number;
  readonly exe: string | null;
  readonly comm: string;
  readonly cmd: string;
}

export interface ServerProcess {
  readonly pid: number;
  readonly exe: string;
  readonly cmdline: readonly string[];
  readonly marker: string | null;
  readonly agentId: string | null;
  readonly opencodeConfig: string | null;
  readonly parents: readonly ParentProcess[];
  readonly hasNonoAncestor: boolean;
}

export interface RuntimeDirectoryEntry {
  readonly name: string;
  readonly size: number;
  readonly isFile: boolean;
  readonly files: readonly string[];
}

export interface GeneratedRuntimeDirectorySnapshot {
  readonly directory: string;
  readonly entries: readonly RuntimeDirectoryEntry[];
  readonly error: string | null;
}

export interface GeneratedBridgeAssetProbe {
  readonly token: string;
  readonly generatedRuntimeDirectory: string;
  readonly packageName: string;
  readonly assetPath: string;
  readonly asset: Buffer;
  readonly sentinelPath: string;
  readonly sentinel: Buffer;
}

export interface UnconfinedBridgeAccess {
  readonly assetReadable: boolean;
  readonly assetWritable: boolean;
  readonly assetRestored: boolean;
  readonly probeCreated: boolean;
  readonly probeRemoved: boolean;
  readonly sentinelReadable: boolean;
}

export interface ToolCallResult {
  readonly callId: string;
  readonly name: string;
  readonly command: string;
  /** The pinned timeline producer reports a shell command's status in `metadata.exit`. */
  readonly exitCode: number | null;
  readonly detailKeys: readonly string[];
  readonly metadataKeys: readonly string[];
  readonly output: string;
  readonly error: string | null;
}

export interface TurnToolNames {
  readonly requestCount: number;
  readonly toolNames: readonly string[];
}

export interface ContainerHandle {
  readonly container: StartedTestContainer;
  readonly logs: string[];
}

export interface Environment extends ContainerHandle {
  readonly client: PaseoClient;
  readonly workspace: PaseoWorkspaceHandle;
  readonly setup: SetupResult;
  readonly agents: Set<string>;
}

export interface LaunchGrants {
  readonly command: string;
  readonly readOnlyLaunchGrants: readonly string[];
  readonly writeGrants: readonly string[];
}

export type TimelineEntry = Awaited<
  ReturnType<PaseoAgentHandle["timeline"]["refetch"]>
>["entries"][number];
