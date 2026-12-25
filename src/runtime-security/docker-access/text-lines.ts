import { StringDecoder } from "node:string_decoder";

/**
 * Splits a byte stream into newline-terminated lines, leaving out any line longer than a fixed
 * limit so untrusted output cannot grow without bound.
 */

/** Splits pushed byte chunks into complete lines, without their newlines. */
export interface LineSplitter {
  /** Returns each complete line in `chunk`, in order; an overlong line is left out. */
  push(chunk: Buffer): readonly string[];
}

/**
 * Creates a splitter that returns lines of at most `maxLength` characters. A line that arrives in
 * several chunks is returned once its newline arrives; an overlong line is dropped as a whole and
 * the following line is returned normally.
 */
export function createLineSplitter(maxLength: number): LineSplitter {
  const decoder = new StringDecoder("utf8");
  let line = "";
  let overLimit = false;
  return {
    push(chunk) {
      const lines: string[] = [];
      const pieces = decoder.write(chunk).split("\n");
      for (let index = 0; index < pieces.length; index += 1) {
        const text = pieces[index];
        if (!overLimit) {
          if (line.length + text.length > maxLength) {
            line = "";
            overLimit = true;
          } else {
            line += text;
          }
        }
        if (index < pieces.length - 1) {
          if (!overLimit) lines.push(line);
          line = "";
          overLimit = false;
        }
      }
      return lines;
    },
  };
}
