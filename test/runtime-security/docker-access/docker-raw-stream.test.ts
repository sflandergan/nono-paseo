import assert from "node:assert/strict";
import test from "node:test";
import { readDockerRawStream } from "../../../src/runtime-security/docker-access/docker-raw-stream.ts";

/** Reading an exec's stdout and stderr from the daemon's raw stream. */

function frame(type: number, text: string): Buffer {
  const header = Buffer.alloc(8);
  header[0] = type;
  header.writeUInt32BE(Buffer.byteLength(text), 4);
  return Buffer.concat([header, Buffer.from(text)]);
}

async function outputOf(chunks: readonly Buffer[]): Promise<{ stdout: string; stderr: string }> {
  const output = { stdout: "", stderr: "" };
  const arriving = (async function* () {
    yield* chunks;
  })();
  for await (const { stream, bytes } of readDockerRawStream(arriving)) {
    output[stream] += bytes.toString("utf8");
  }
  return output;
}

test("stdout and stderr sent over one connection are told apart", async () => {
  const stream = Buffer.concat([frame(1, "open\n"), frame(2, "warning"), frame(1, "1 app\n")]);
  assert.deepEqual(await outputOf([stream]), { stdout: "open\n1 app\n", stderr: "warning" });
});

test("output whose header arrives in two chunks is read completely", async () => {
  const stream = frame(1, "open\n");
  assert.deepEqual(await outputOf([stream.subarray(0, 5), stream.subarray(5)]), {
    stdout: "open\n",
    stderr: "",
  });
});
