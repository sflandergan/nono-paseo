import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { setTrustedContainerUser, stopModelServerQuietly } from "./commands.ts";
import { uniqueName } from "./fixture-worktree.ts";
import { hostDocker } from "./host-docker.ts";
import {
  DAEMON_CONFIG,
  DAEMON_PORT,
  PASEO_HOME,
  PASEO_HOME_VARIABLE,
  USER_HOME,
} from "./paseo-daemon.ts";

// Starts and stops the disposable integration container, sharing the Docker socket and a
// workspace directory with it.

export const INTEGRATION_DIR = fileURLToPath(new URL("..", import.meta.url));
export const REPOSITORY_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
export const FIXTURES_DIR = join(INTEGRATION_DIR, "fixtures");
export const DIST_DIR = join(REPOSITORY_ROOT, "dist");

/**
 * The Docker builder's idle time for the integration suite, derived from the longest measured gap
 * between builds in the Docker builds scenario (87 ms): twice that gap rounded up is 1 s, below the
 * 5 s floor. The floor gives ~57x headroom so the builder stays running between builds; there is no
 * CI multiplier because even a 10x slower runner gaps ~870 ms, well under 5 s.
 */
export const DOCKER_BUILDER_IDLE_MS = 5_000;

export interface ContainerHandle {
  readonly container: StartedTestContainer;
  readonly logs: string[];
  /** A directory at the same path on the Docker host and in the Paseo container. */
  readonly mountsDirectory: string;
}

/** A Docker volume mounted at its daemon mountpoint path inside the Paseo container. */
interface SharedMount {
  readonly volumeName: string;
  /** The volume's daemon mountpoint, which is also its path in the container. */
  readonly directory: string;
}

/** The daemon socket to mount; Docker Desktop maps `/var/run/docker.sock` to its own daemon. */
function hostDockerSocket(): string {
  const dockerHost = process.env["DOCKER_HOST"];
  return dockerHost?.startsWith("unix://")
    ? dockerHost.slice("unix://".length)
    : "/var/run/docker.sock";
}

/**
 * Reads the mounted socket's group and mode as a container sees them, using a short-lived helper
 * container. Fails when the group cannot write, because no unprivileged user could then connect.
 */
async function dockerSocketGroup(socketPath: string): Promise<string> {
  const helper = await new GenericContainer("alpine:3.20")
    .withBindMounts([{ source: socketPath, target: "/var/run/docker.sock", mode: "rw" }])
    .withCommand(["sleep", "120"])
    .start();
  try {
    const result = await helper.exec(["stat", "-c", "%g %a", "/var/run/docker.sock"]);
    const [group = "", mode = "0"] = result.output.trim().split(" ");
    if ((Number.parseInt(mode, 8) & 0o020) === 0) {
      throw new Error(
        `the Docker socket ${socketPath} has mode ${mode} inside containers; the Docker access step needs a socket its group can write`,
      );
    }
    return group;
  } finally {
    await helper.stop();
  }
}

/**
 * Builds the disposable image, starts the daemon as the unprivileged fixture user with the Docker
 * socket's group, and registers cleanup. The image itself also defaults to that user; the explicit
 * user keeps the test independent of image metadata changes. The daemon talks to the host daemon
 * only through the mounted socket.
 */
export async function startContainer(t: TestContext): Promise<ContainerHandle> {
  assertBuiltArtifact();
  const logs: string[] = [];
  const image = await GenericContainer.fromDockerfile(INTEGRATION_DIR, "Dockerfile")
    .withCache(false)
    .build();
  const socketPath = hostDockerSocket();
  const socketGroup = await dockerSocketGroup(socketPath);
  setTrustedContainerUser(`paseo:${socketGroup}`);
  const sharedMount = await createSharedMount();
  const container = await configureContainer(
    image,
    logs,
    socketPath,
    socketGroup,
    sharedMount,
  ).start();
  const probe = await container.exec(["test", "-w", "/var/run/docker.sock"], {
    user: `paseo:${socketGroup}`,
  });
  assert.equal(
    probe.exitCode,
    0,
    "the Paseo daemon's user cannot write to the mounted Docker socket",
  );
  t.after(async () => {
    await stopModelServerQuietly(container);
    await container.stop();
    await removeSharedMount(sharedMount);
  });
  return { container, logs, mountsDirectory: sharedMount.directory };
}

function configureContainer(
  image: GenericContainer,
  logs: string[],
  socketPath: string,
  socketGroup: string,
  sharedMount: SharedMount,
): GenericContainer {
  return image
    .withUser(`paseo:${socketGroup}`)
    .withExposedPorts(DAEMON_PORT)
    .withEnvironment({
      [PASEO_HOME_VARIABLE]: PASEO_HOME,
      PASEO_LISTEN: `0.0.0.0:${DAEMON_PORT}`,
      PASEO_RELAY_ENABLED: "false",
      PASEO_WEB_UI_ENABLED: "false",
      // The idle time must exceed the longest gap between builds in the Docker builds scenario so
      // the Docker builder stays running between builds.
      NONO_PASEO_DOCKER_BUILDER_IDLE_MS: String(DOCKER_BUILDER_IDLE_MS),
    })
    .withCommand([
      "bash",
      "-c",
      `${materializeHomeCommand()} && ` +
        `mkdir -p "${PASEO_HOME}" && ` +
        `printf '%s' '${DAEMON_CONFIG}' > "${PASEO_HOME}/config.json" && ` +
        `paseo daemon run --home "${PASEO_HOME}" & exec sleep infinity`,
    ])
    .withWaitStrategy(
      Wait.forHttp("/api/health", DAEMON_PORT).forStatusCode(200).withStartupTimeout(180_000),
    )
    .withBindMounts([
      { source: socketPath, target: "/var/run/docker.sock", mode: "rw" },
      { source: sharedMount.volumeName, target: sharedMount.directory, mode: "rw" },
    ])
    .withDroppedCapabilities("ALL")
    .withSecurityOpt("no-new-privileges")
    .withCopyFilesToContainer(fixtureCopies())
    .withLogConsumer((stream) => {
      stream.on("data", (chunk: Buffer) => {
        logs.push(chunk.toString());
        if (logs.length > 2000) logs.shift();
      });
    });
}

/**
 * Creates a Docker volume and mounts it into the container at the daemon's mountpoint path, so
 * both sides see the same path and contents on a filesystem the nono sandbox can grant.
 */
async function createSharedMount(): Promise<SharedMount> {
  const volumeName = uniqueName("nono-paseo-mounts");
  await hostDocker(["volume", "create", volumeName]);
  const mountpoint = await hostDocker([
    "volume",
    "inspect",
    "--format",
    "{{.Mountpoint}}",
    volumeName,
  ]);
  const directory = mountpoint.trim();
  // The daemon mounts a fresh volume root-owned; the fixture user writes the workspace.
  await hostDocker([
    "run",
    "--rm",
    "--user",
    "root",
    "-v",
    `${volumeName}:/shared`,
    "alpine:3.20",
    "chmod",
    "777",
    "/shared",
  ]);
  return { volumeName, directory };
}

async function removeSharedMount(sharedMount: SharedMount): Promise<void> {
  await hostDocker(["volume", "rm", "-f", sharedMount.volumeName]).catch(() => undefined);
}

function materializeHomeCommand(): string {
  return [
    `mkdir -p ${USER_HOME}/.opencode/bin ${USER_HOME}/.config ${USER_HOME}/.cache ${USER_HOME}/.local/share ${USER_HOME}/.local/state`,
    `cp -a /opt/integration-home/. ${USER_HOME}/`,
    `cp /opt/opencode/bin/opencode ${USER_HOME}/.opencode/bin/opencode`,
    `test -x ${USER_HOME}/.opencode/bin/opencode`,
    `test -L ${USER_HOME}/.config/opencode/plugins/nono-sandbox.ts`,
  ].join(" && ");
}

function fixtureCopies() {
  return [
    { source: join(FIXTURES_DIR, "setup.mjs"), target: "/fixtures/setup.mjs", mode: 0o644 },
    {
      source: join(FIXTURES_DIR, "model-server.mjs"),
      target: "/fixtures/model-server.mjs",
      mode: 0o644,
    },
    { source: join(FIXTURES_DIR, "opencode.json"), target: "/fixtures/opencode.json", mode: 0o644 },
    {
      source: join(FIXTURES_DIR, "inspect-servers.mjs"),
      target: "/fixtures/inspect-servers.mjs",
      mode: 0o644,
    },
    {
      source: join(FIXTURES_DIR, "inspect-runtime-directory.mjs"),
      target: "/fixtures/inspect-runtime-directory.mjs",
      mode: 0o644,
    },
    {
      source: join(DIST_DIR, "index.server.ts"),
      target: "/fixtures/plugin/index.server.ts",
      mode: 0o644,
    },
    {
      source: join(DIST_DIR, "paseo-plugin.json"),
      target: "/fixtures/plugin/paseo-plugin.json",
      mode: 0o644,
    },
  ];
}

function assertBuiltArtifact(): void {
  const entries = readdirSync(DIST_DIR).sort();
  if (
    entries.length !== 2 ||
    entries[0] !== "index.server.ts" ||
    entries[1] !== "paseo-plugin.json"
  ) {
    throw new Error(`dist must contain only the installable artifact, got ${entries.join(", ")}`);
  }
  const manifest = JSON.parse(readFileSync(join(DIST_DIR, "paseo-plugin.json"), "utf8")) as {
    id?: unknown;
  };
  if (manifest.id !== "nono-paseo") {
    throw new Error(`dist/paseo-plugin.json has unexpected id ${String(manifest.id)}`);
  }
  assertArtifactIsNewerThanSources();
}

function assertArtifactIsNewerThanSources(): void {
  const artifact = join(DIST_DIR, "index.server.ts");
  const artifactMtime = statSync(artifact).mtimeMs;
  const newestSource = findNewestSourceFile();
  if (artifactMtime < newestSource.mtimeMs) {
    throw new Error(
      `dist/index.server.ts is older than ${newestSource.path}; rebuild with "pnpm run build" before installing`,
    );
  }
}

function findNewestSourceFile(): { readonly path: string; readonly mtimeMs: number } {
  let newest = { path: join(REPOSITORY_ROOT, "src"), mtimeMs: 0 };
  const pending = [newest.path];
  while (pending.length > 0) {
    const directory = pending.pop() as string;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      const mtimeMs = statSync(path).mtimeMs;
      if (mtimeMs > newest.mtimeMs) {
        newest = { path, mtimeMs };
      }
    }
  }
  return newest;
}
