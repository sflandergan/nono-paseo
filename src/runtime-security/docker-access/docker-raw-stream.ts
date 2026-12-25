/**
 * Reads Docker's raw stream format, in which the daemon sends an exec's stdout and stderr over one
 * connection: frames of an 8-byte header, naming the stream and the payload length, and the payload.
 */

/** A piece of one output stream. */
export interface DockerRawStreamOutput {
  readonly stream: "stdout" | "stderr";
  readonly bytes: Buffer;
}

const HEADER_LENGTH = 8;
const STDERR_STREAM_TYPE = 2;

/** Yields the payloads as they arrive; a long payload is yielded in several pieces, never kept. */
export async function* readDockerRawStream(
  chunks: AsyncIterable<Buffer>,
): AsyncGenerator<DockerRawStreamOutput> {
  let header = Buffer.alloc(0);
  let remaining = 0;
  for await (const chunk of chunks) {
    let rest = chunk;
    while (rest.length > 0) {
      if (remaining === 0) {
        const missing = HEADER_LENGTH - header.length;
        header = Buffer.concat([header, rest.subarray(0, missing)]);
        rest = rest.subarray(missing);
        if (header.length < HEADER_LENGTH) break;
        remaining = header.readUInt32BE(4);
      }
      const bytes = rest.subarray(0, remaining);
      if (bytes.length > 0) {
        yield { stream: header[0] === STDERR_STREAM_TYPE ? "stderr" : "stdout", bytes };
      }
      rest = rest.subarray(bytes.length);
      remaining -= bytes.length;
      if (remaining === 0) header = Buffer.alloc(0);
    }
  }
}
