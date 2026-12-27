import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { waitFor } from "../support/commands.ts";
import { DOCKER_BUILDER_IDLE_MS } from "../support/container.ts";
import type { Environment } from "../support/environment.ts";
import { WORKTREE, uniqueName } from "../support/fixture-worktree.ts";
import {
  hostDocker,
  hostDockerContainerRunning,
  hostDockerOutput,
} from "../support/host-docker.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

// Integration scenario proving an agent's Docker builder uses images in the host's Docker daemon
// as build bases, under any name, while a local name the daemon lacks still fails.

/** Names and paths of one scenario run. */
interface BaseNames {
  /** The image the agent builds first and uses as a base. */
  readonly base: string;
  /** The base tagged with a Docker registry host that never resolves. */
  readonly baseOnOtherHost: string;
  /** The image built from a base. */
  readonly derived: string;
  /** The base tagged by the host only. */
  readonly hostOnly: string;
  /** A local image name the daemon does not have. */
  readonly missing: string;
  readonly directory: string;
  /** The agent's Docker builder container, named from the agent's path key. */
  readonly builder: string;
}

const BASE_IMAGE = "alpine:3.20";
const PUBLIC_IMAGE = "busybox:1.37";
const IDLE_STOP_TIMEOUT_MS = DOCKER_BUILDER_IDLE_MS + 60_000;

/**
 * An agent builds an image and then builds others from it: directly, with `--pull --no-cache`
 * after a cache prune, after its Docker builder stopped when idle, after rebuilding the base,
 * from a tag on an unresolvable registry host, and from a tag only the host added. A build from
 * the public image succeeds, and a build from a local name the daemon does not have fails. Runs
 * on its own agent, removes its images, and archives the agent also after a failure, reporting
 * the last 50 log lines of the Docker builder.
 */
export async function scenarioDockerLocalBuildBases(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  const agent = await createAgent(environment, "docker-local-bases", "docker local build bases");
  const names = baseNames(agent.id);
  let failure: { readonly error: unknown } | null = null;
  let builderLogs = "";
  try {
    await assertBuildsFromOwnImage(environment, agent, names);
    await assertBuildsAfterIdleStop(environment, agent, names);
    await assertBuildsFromRebuiltImage(environment, agent, names);
    await assertBuildsFromOtherRegistryHost(environment, agent, names);
    await assertBuildsFromHostTaggedImage(environment, agent, names);
    await assertPublicAndMissingImages(environment, agent, names);
  } catch (error) {
    failure = { error };
    builderLogs = await hostDockerOutput(["logs", "--tail", "50", names.builder]);
  } finally {
    await archiveAgent(environment, agent.id).catch(() => undefined);
    await removeImages(names);
  }
  if (failure !== null) {
    t.diagnostic(`Docker builder ${names.builder} logs (last 50 lines):\n${builderLogs}`);
    throw failure.error;
  }
}

function baseNames(agentId: string): BaseNames {
  const token = uniqueName("base");
  const key = createHash("sha256").update(agentId, "utf8").digest("hex").slice(0, 16);
  return {
    base: `nono-paseo-${token}:base`,
    baseOnOtherHost: `registry.invalid/nono-paseo/${token}:base`,
    derived: `nono-paseo-${token}:derived`,
    hostOnly: `nono-paseo-${token}:host`,
    missing: `nono-paseo-${token}:missing`,
    directory: `${WORKTREE}/local-bases`,
    builder: `nono-paseo-${key}-builder`,
  };
}

async function removeImages(names: BaseNames): Promise<void> {
  for (const image of [names.base, names.baseOnOtherHost, names.derived, names.hostOnly]) {
    await hostDocker(["rmi", "-f", image]).catch(() => undefined);
  }
}

/** Builds the base with `content` in /base. */
function buildBase(names: BaseNames, content: string): string {
  const dockerfile = `FROM ${BASE_IMAGE}\\nRUN echo ${content} > /base\\n`;
  return `mkdir -p ${names.directory} && printf '%b' '${dockerfile}' | docker buildx build --load -t ${names.base} -f - ${names.directory}`;
}

/** Builds the derived image from `base`; its build prints /base when there is one. */
function buildFrom(names: BaseNames, base: string, options = ""): string {
  const dockerfile = `FROM ${base}\\nRUN cat /base 2>/dev/null || echo no-base\\n`;
  return `printf '%b' '${dockerfile}' | docker buildx build --progress=plain ${options} --load -t ${names.derived} -f - ${names.directory}`;
}

async function assertBuildsFromOwnImage(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("ownbase"), {
    buildBase: buildBase(names, "first-base"),
    buildDerived: buildFrom(names, names.base),
    pruneBuildCache: "docker buildx prune --all --force",
    buildWithoutCache: buildFrom(names, names.base, "--pull --no-cache"),
  });
  assertSuccess(calls.buildBase);
  assertSuccess(calls.buildDerived);
  assert.match(calls.buildDerived.output, /first-base/);
  assertSuccess(calls.pruneBuildCache);
  assertSuccess(calls.buildWithoutCache);
  assert.match(calls.buildWithoutCache.output, /first-base/);
}

async function assertBuildsAfterIdleStop(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  await waitFor(
    "the idle Docker builder to stop",
    async () => !(await hostDockerContainerRunning(names.builder)),
    IDLE_STOP_TIMEOUT_MS,
  );
  const calls = await runScriptedTurn(environment, agent, uniqueName("idlebase"), {
    buildAfterIdleStop: buildFrom(names, names.base, "--no-cache"),
  });
  assertSuccess(calls.buildAfterIdleStop);
  assert.match(calls.buildAfterIdleStop.output, /first-base/);
}

async function assertBuildsFromRebuiltImage(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("rebuiltbase"), {
    rebuildBase: buildBase(names, "second-base"),
    buildDerived: buildFrom(names, names.base),
  });
  assertSuccess(calls.rebuildBase);
  assertSuccess(calls.buildDerived);
  assert.match(calls.buildDerived.output, /second-base/);
}

async function assertBuildsFromOtherRegistryHost(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("otherhost"), {
    tagBase: `docker tag ${names.base} ${names.baseOnOtherHost}`,
    buildDerived: buildFrom(names, names.baseOnOtherHost, "--no-cache"),
  });
  assertSuccess(calls.tagBase);
  assertSuccess(calls.buildDerived);
  assert.match(calls.buildDerived.output, /second-base/);
}

async function assertBuildsFromHostTaggedImage(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  await hostDocker(["tag", names.base, names.hostOnly]);
  const calls = await runScriptedTurn(environment, agent, uniqueName("hosttagged"), {
    buildDerived: buildFrom(names, names.hostOnly, "--no-cache"),
  });
  assertSuccess(calls.buildDerived);
  assert.match(calls.buildDerived.output, /second-base/);
}

async function assertPublicAndMissingImages(
  environment: Environment,
  agent: PaseoAgentHandle,
  names: BaseNames,
): Promise<void> {
  const calls = await runScriptedTurn(environment, agent, uniqueName("publicmissing"), {
    buildFromPublicImage: buildFrom(names, PUBLIC_IMAGE, "--no-cache"),
    buildFromMissingImage: buildFrom(names, names.missing, "--no-cache"),
  });
  assertSuccess(calls.buildFromPublicImage);
  assert.match(calls.buildFromPublicImage.output, /no-base/);
  assert.notEqual(
    calls.buildFromMissingImage.exitCode,
    0,
    `a missing local image was resolved: ${calls.buildFromMissingImage.output}`,
  );
  assert.match(calls.buildFromMissingImage.output, /failed to resolve source metadata/);
}
