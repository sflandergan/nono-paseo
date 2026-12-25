# Task 03: Copy images into a Docker builder

**Objective:** The plugin can run its own commands in a Docker builder and store a complete copy of a daemon image there.

**Depends on:** Task 01 (`DockerImageId`), Task 02 (`DockerBuilderCommand`, `storeImageCopy`)

**Files:**
- Create: `src/runtime-security/docker-access/text-lines.ts` — splits a byte stream into lines of limited length
- Create: `src/runtime-security/docker-access/docker-raw-stream.ts` — separates stdout and stderr in Docker's exec stream
- Create: `src/runtime-security/docker-access/docker-builder/docker-builder-exec.ts` — runs the plugin's commands in a Docker builder
- Create: `src/runtime-security/docker-access/docker-builder/docker-image-copy.ts` — copies one image from the daemon into a Docker builder
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts` — exports images and runs the mirror's commands
- Create: `test/runtime-security/docker-access/fake-docker-image-mirror.ts` — answers the plugin's commands as the scripts of Task 02 do
- Test: `test/runtime-security/docker-access/text-lines.test.ts`
- Test: `test/runtime-security/docker-access/docker-raw-stream.test.ts`
- Test: `test/runtime-security/docker-access/docker-builder/docker-image-copy.test.ts`

**Declarations:**

```ts
// text-lines.ts
interface LineSplitter { push(chunk: Buffer): readonly string[] }
function createLineSplitter(maxLength: number): LineSplitter;

// docker-raw-stream.ts
interface DockerRawStreamOutput { readonly stream: "stdout" | "stderr"; readonly bytes: Buffer }
function readDockerRawStream(chunks: AsyncIterable<Buffer>): AsyncGenerator<DockerRawStreamOutput>;

// docker-builder-exec.ts
interface DockerBuilderExec {
  readonly input: Writable;
  readonly lines: AsyncIterator<string>;
  /** Rejects with the command's error output when it ends without another line. */
  nextLine(): Promise<string>;
  close(): void;
}
function openDockerBuilderExec(
  daemon: DockerDaemonClient, containerId: ContainerId, command: DockerBuilderCommand, signal: AbortSignal,
): Promise<DockerBuilderExec>;
/**
 * Runs a command that needs no input and returns its result. The mirror's scripts print their result as
 * one line, such as `configured`, `restart`, or `removed`.
 */
function runInDockerBuilder(
  daemon: DockerDaemonClient, containerId: ContainerId, command: DockerBuilderCommand, signal: AbortSignal,
): Promise<string>;

// docker-image-copy.ts
function copyDockerImage(
  daemon: DockerDaemonClient, containerId: ContainerId, id: DockerImageId, signal: AbortSignal,
): Promise<void>;
/** Private. Starts the daemon's export of the image and returns the archive as a stream. */
function exportDockerImage(daemon: DockerDaemonClient, id: DockerImageId, signal: AbortSignal): Promise<IncomingMessage>;

// from Task 02
/** Program and arguments of an exec in the Docker builder. */
type DockerBuilderCommand = readonly string[];
/** Runs the store script: it saves the image archive from stdin as an image copy, unless that copy exists. */
function storeImageCopy(id: DockerImageId): DockerBuilderCommand;
```

**Flow:**

```text
Image needed in the Docker builder
└─► copyDockerImage(daemon, containerId, id, signal) (new)
    ├─► openDockerBuilderExec(daemon, containerId, storeImageCopy(id), signal) → DockerBuilderExec (new)
    │   ├─▷ [Docker daemon] POST /containers/{id}/exec (command, no user) → Id
    │   ├─▷ [Docker daemon] POST /exec/{id}/start (upgrade) → stdin and output stream
    │   ├─► readDockerRawStream(stream) → stdout and stderr pieces (new)
    │   └─► LineSplitter.push(stdout piece) → lines (new)
    ├─► DockerBuilderExec.nextLine() → "stored" | "send" (new)
    ├─► exportDockerImage(daemon, id, signal) → archive stream (new)
    │   └─▷ [Docker daemon] GET /images/get (names = image ID) → archive
    └─► DockerBuilderExec.nextLine() → "stored" (new)
```

1. `copyDockerImage`: `stored` as the first line means the copy exists, and nothing is exported. Only after `send` is the image exported and streamed into the command's stdin.
2. `copyDockerImage`: succeeds only when the archive was sent completely and the command then prints `stored`. It closes the exec in every case.
3. `exportDockerImage`: when the daemon answers the export with any status but 200, the copy fails with an error that names this status.
4. `DockerBuilderExec.nextLine`: when the command ends early, the error is its stderr, limited to 1,024 characters, or the abort reason when `signal` fired.
5. `LineSplitter.push`: a line over the limit is left out and the next line is returned normally; stdout lines are limited to 1,024 characters.
6. `openDockerBuilderExec`: an abort of `signal` ends the command at any time, before or after it started.

**Test scenarios:**

`text-lines.test.ts`
- a line that arrives in two chunks is returned once it is complete
- a line longer than 1,024 characters is left out and the line after it is returned

`docker-raw-stream.test.ts`
- stdout and stderr sent over one connection are told apart
- output whose header arrives in two chunks is read completely

`docker-image-copy.test.ts`
- an image is exported by its ID and stored under that ID
- an image the Docker builder already has is not exported again
- a copy fails with status 500 when the daemon refuses the export with it
- a copy fails with the Docker builder's reason when it cannot store the archive
- a copy that takes longer than its time limit fails and stores nothing

**Constraints:**
- Never set `User` on these execs and never use Docker's archive API: root-owned files would break the mirror.
- These execs go directly to the daemon, not through the proxy, so they never count as Docker builder activity.
- Stream the archive; never hold it in memory.
- `git show c043890:plans/2026-12-24-local-images-as-build-bases/tasks/04-copy-images-into-docker-builder.md` holds a tested version of these modules.

**Verify:** `node --experimental-import-text --test test/runtime-security/docker-access/text-lines.test.ts test/runtime-security/docker-access/docker-raw-stream.test.ts test/runtime-security/docker-access/docker-builder/docker-image-copy.test.ts` — all scenarios pass; then `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`

**Commit:** `feat: copy images into a Docker builder (#52)`
