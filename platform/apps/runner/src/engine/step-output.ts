// The output of a step container (issue #128, ADR-C05 D2): stdout and stderr in the order Docker wrote
// them, at most 4,194,304 characters. Longer output keeps its **end**, where test runners print
// their summary, and is marked. The log is read as a stream: only the end is held in memory.
import { STEP_LOG_FILE_MIB } from '../docker/guard-step.js';

/** `output` in contracts/schema/engine-api.v1.schema.json. */
export const MAX_STEP_OUTPUT_CHARS = 4_194_304;
const HEADER_BYTES = 8;
const BLOCK_BYTES = 64 * 1024;
/** More than Docker's `local` log driver writes around one entry (time, stream, part, sizes). */
const ENTRY_OVERHEAD_BYTES = 160;

export interface StepOutputOptions {
  readonly maxChars?: number;
  readonly logFileBytes?: number;
}

export class StepOutput {
  readonly #maxChars: number;
  readonly #maxBytes: number;
  readonly #logFileBytes: number;
  #header = Buffer.alloc(0);
  #frameLeft = 0;
  /** Full blocks, the oldest first. Blocks, not frames: a log can have millions of short lines. */
  #blocks: Buffer[] = [];
  #block: Buffer;
  #used = 0;
  #dropped = false;
  /** At least what the entries read so far take on disk. */
  #logBytes = 0;

  constructor(options: StepOutputOptions = {}) {
    this.#maxChars = options.maxChars ?? MAX_STEP_OUTPUT_CHARS;
    // A character of UTF-8 has at most four bytes.
    this.#maxBytes = this.#maxChars * 4;
    this.#block = Buffer.alloc(Math.min(BLOCK_BYTES, this.#maxBytes));
    this.#logFileBytes = options.logFileBytes ?? STEP_LOG_FILE_MIB * 1024 * 1024;
  }

  get heldBytes(): number {
    return this.#blocks.length * this.#block.length + this.#used;
  }

  /** Takes the next bytes of Docker's multiplexed stream, cut anywhere. */
  push(chunk: Buffer): void {
    let at = 0;
    while (at < chunk.length) {
      if (this.#frameLeft > 0) {
        const part = chunk.subarray(at, at + this.#frameLeft);
        this.#frameLeft -= part.length;
        at += part.length;
        this.#keep(part);
        continue;
      }
      const part = chunk.subarray(at, at + HEADER_BYTES - this.#header.length);
      at += part.length;
      this.#header = Buffer.concat([this.#header, part]);
      if (this.#header.length < HEADER_BYTES) return;
      this.#frameLeft = this.#header.readUInt32BE(4);
      this.#logBytes += this.#frameLeft + ENTRY_OVERHEAD_BYTES;
      this.#header = Buffer.alloc(0);
    }
  }

  #keep(part: Buffer): void {
    for (let at = 0; at < part.length;) {
      const copied = part.copy(this.#block, this.#used, at);
      at += copied;
      this.#used += copied;
      if (this.#used < this.#block.length) return;
      this.#blocks.push(this.#block);
      this.#used = 0;
      const spare = this.#blocks.length * this.#block.length - this.#maxBytes;
      // The dropped block is used again.
      const oldest = spare >= this.#block.length ? this.#blocks.shift() : undefined;
      if (oldest !== undefined) this.#dropped = true;
      this.#block = oldest ?? Buffer.alloc(this.#block.length);
    }
  }

  end(): { readonly text: string; readonly truncated: boolean } {
    const bytes = Buffer.concat([...this.#blocks, this.#block.subarray(0, this.#used)]);
    let start = 0;
    // Do not start with the rest of a character whose first byte is gone.
    while (this.#dropped && start < 3 && ((bytes[start] ?? 0) & 0xc0) === 0x80) start += 1;
    const text = bytes.subarray(start).toString('utf8');
    const kept = lastCharacters(text, this.#maxChars);
    // Docker removes the oldest log file without a word. That leaves one full file, so a log that
    // could fill a file may be incomplete: it is marked, and the step never passes.
    const rotated = this.#logBytes >= this.#logFileBytes;
    return { text: kept, truncated: this.#dropped || rotated || kept.length < text.length };
  }
}

/** The last `max` characters (code points, as JSON Schema counts them) of well-formed text. */
function lastCharacters(text: string, max: number): string {
  let start = text.length;
  for (let count = 0; count < max && start > 0; count++) {
    const unit = text.charCodeAt(start - 1);
    start -= unit >= 0xdc00 && unit <= 0xdfff ? 2 : 1;
  }
  return text.slice(start);
}
