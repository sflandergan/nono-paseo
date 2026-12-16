import { PASEO_HOME, USER_HOME } from "./paseo-daemon.ts";
import { runQuietly } from "./commands.ts";
import type { ContainerHandle } from "./container.ts";

/** Collects bounded container, process, plugin, model-server, and OpenCode diagnostics. */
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
  return sections.join("\n\n").slice(-30_000);
}
