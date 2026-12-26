/*
 * An adaptive binary range coder. Each yes-or-no answer costs less the better it was predicted, and
 * the prediction is learnt from the answers before it, so a file carries no tables of its own.
 */

const CERTAIN = 4096;
/** How fast a prediction follows what it sees: a smaller number follows faster. */
const PATIENCE = 5;
const REFILL = 0x100_0000;

/** The odds that each kind of answer is "no", in parts of 4096. They start even. */
export function evenOdds(kinds: number): Uint16Array {
  return new Uint16Array(kinds).fill(CERTAIN / 2);
}

/**
 * What a file's description is written against. The writer is given each value and hands it back; the reader
 * ignores what it is given and hands back what the file says. One description therefore serves both.
 */
export interface BitCoder {
  /** One answer, predicted by `odds[kind]`. */
  bit: (odds: Uint16Array, kind: number, value: number) => number;
  /** A number of so many bits that nothing predicts. */
  raw: (bits: number, value: number) => number;
}

export class RangeWriter implements BitCoder {
  readonly #bytes: number[] = [];
  #low = 0;
  #range = 0xffff_ffff;
  #held = 0;
  #pending = 1;

  bit(odds: Uint16Array, kind: number, value: number): number {
    const no = odds[kind] ?? CERTAIN / 2;
    const bound = (this.#range >>> 12) * no;
    if (value) {
      this.#low += bound;
      this.#range -= bound;
      odds[kind] = no - (no >> PATIENCE);
    } else {
      this.#range = bound;
      odds[kind] = no + ((CERTAIN - no) >> PATIENCE);
    }
    this.#refill();
    return value;
  }

  raw(bits: number, value: number): number {
    for (let place = bits - 1; place >= 0; place -= 1) {
      this.#range >>>= 1;
      if ((value >> place) & 1) this.#low += this.#range;
      this.#refill();
    }
    return value;
  }

  finish(): Uint8Array {
    for (let count = 0; count < 5; count += 1) this.#shift();
    return Uint8Array.from(this.#bytes);
  }

  #refill() {
    while (this.#range < REFILL) {
      this.#range = (this.#range * 256) >>> 0;
      this.#shift();
    }
  }

  /** Lets go of the top byte once nothing that follows can still carry into it. */
  #shift() {
    if (this.#low < 0xff00_0000 || this.#low > 0xffff_ffff) {
      const carry = this.#low > 0xffff_ffff ? 1 : 0;
      let byte = this.#held;
      for (; this.#pending > 0; this.#pending -= 1) {
        this.#bytes.push((byte + carry) & 255);
        byte = 255;
      }
      this.#held = Math.floor(this.#low / REFILL) & 255;
    }
    this.#pending += 1;
    this.#low = (this.#low % REFILL) * 256;
  }
}

export class RangeReader implements BitCoder {
  readonly #bytes: Uint8Array;
  #range = 0xffff_ffff;
  #code = 0;
  #at = 1;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    for (let count = 0; count < 4; count += 1) this.#take();
  }

  bit(odds: Uint16Array, kind: number): number {
    const no = odds[kind] ?? CERTAIN / 2;
    const bound = (this.#range >>> 12) * no;
    const value = this.#code < bound ? 0 : 1;
    if (value) {
      this.#code -= bound;
      this.#range -= bound;
      odds[kind] = no - (no >> PATIENCE);
    } else {
      this.#range = bound;
      odds[kind] = no + ((CERTAIN - no) >> PATIENCE);
    }
    this.#refill();
    return value;
  }

  raw(bits: number): number {
    let value = 0;
    for (let place = 0; place < bits; place += 1) {
      this.#range >>>= 1;
      const set = this.#code >= this.#range;
      if (set) this.#code -= this.#range;
      value = value * 2 + (set ? 1 : 0);
      this.#refill();
    }
    return value;
  }

  #refill() {
    while (this.#range < REFILL) {
      this.#range = (this.#range << 8) >>> 0;
      this.#take();
    }
  }

  #take() {
    this.#code = ((this.#code << 8) | (this.#bytes[this.#at] ?? 0)) >>> 0;
    this.#at += 1;
  }
}

/** A whole number of `bits` bits, coded from the top so that each bit is predicted by those above it. */
export function codeNumber(coder: BitCoder, odds: Uint16Array, start: number, bits: number, value: number): number {
  let node = 1;
  for (let place = bits - 1; place >= 0; place -= 1) {
    node = node * 2 + coder.bit(odds, start + node, (value >> place) & 1);
  }
  return node - (1 << bits);
}
