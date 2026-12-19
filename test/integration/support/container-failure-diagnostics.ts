import type { StartedTestContainer } from "testcontainers";
import { PASEO_HOME, USER_HOME } from "./paseo-daemon.ts";
import { runQuietly } from "./commands.ts";
import type { ContainerHandle } from "./container.ts";

/**
 * Collects bounded container, process, plugin, model-server, OpenCode, and Docker builder
 * diagnostics.
 */
export async function collectContainerFailureDiagnostics(handle: ContainerHandle): Promise<string> {
  const sections: string[] = [];
  sections.push(`container logs:\n${handle.logs.join("")}`);
  sections.push(
    `processes:\n${await runQuietly(handle.container, ["ps", "-eo", "pid,ppid,args"])}`,
  );
  sections.push(
    `plugin logs:\n${await runQuietly(handle.container, [
      "paseo",
      "plugin",
      "logs",
      "nono-paseo",
      "--home",
      PASEO_HOME,
      "--json",
    ])}`,
  );
  sections.push(
    `model server log:\n${await runQuietly(handle.container, [
      "bash",
      "-c",
      "tail -80 /work/model-logs/model-server.log 2>/dev/null || true",
    ])}`,
  );
  sections.push(
    `opencode log:\n${await runQuietly(handle.container, [
      "bash",
      "-c",
      `tail -80 ${USER_HOME}/.local/share/opencode/log/opencode.log 2>/dev/null || true`,
    ])}`,
  );
  // Last, so the bounded tail slice keeps it: a builder that dies at start (for example when
  // rootless BuildKit cannot create its user namespace) explains a failed build by itself.
  sections.push(`docker builder containers:\n${await dockerBuilderContainers(handle.container)}`);
  return sections.join("\n\n").slice(-30_000);
}

/** Logs of the host daemon's `nono-paseo-<key>-builder` containers that still exist. */
async function dockerBuilderContainers(container: StartedTestContainer): Promise<string> {
  const listing = await runQuietly(container, [
    "docker",
    "ps",
    "-a",
    "--filter",
    "name=nono-paseo-",
    "--format",
    "{{.Names}} {{.Status}}",
  ]);
  const builders = listing
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("nono-paseo-") && line.split(" ")[0]?.endsWith("-builder"));
  if (builders.length === 0) return "(none)";
  const sections = await Promise.all(
    builders.map(async (line) => {
      const name = line.split(" ")[0] ?? line;
      const logs = await runQuietly(container, ["docker", "logs", "--tail", "50", name]);
      return `${line}\n${logs}`;
    }),
  );
  return sections.join("\n\n");
}
