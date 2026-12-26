import { readFile } from "node:fs/promises";

import subsetter from "harfbuzzjs/dist/harfbuzz-subset.wasm" with { type: "file" };
import { z } from "zod";

import { read } from "../command-line/command";

/** The part of HarfBuzz's C interface that cuts a font down. Pointers are plain numbers. */
interface HarfBuzz {
  readonly memory: WebAssembly.Memory;
  readonly _initialize: () => void;
  readonly malloc: (size: number) => number;
  readonly free: (pointer: number) => void;
  readonly hb_blob_create: (data: number, length: number, mode: number, user: number, destroy: number) => number;
  readonly hb_blob_destroy: (blob: number) => void;
  readonly hb_blob_get_data: (blob: number, length: number) => number;
  readonly hb_blob_get_length: (blob: number) => number;
  readonly hb_face_create: (blob: number, index: number) => number;
  readonly hb_face_destroy: (face: number) => void;
  readonly hb_face_reference_blob: (face: number) => number;
  readonly hb_set_add: (set: number, value: number) => void;
  readonly hb_set_clear: (set: number) => void;
  readonly hb_subset_input_create_or_fail: () => number;
  readonly hb_subset_input_destroy: (input: number) => void;
  readonly hb_subset_input_pin_axis_location: (input: number, face: number, axis: number, value: number) => number;
  readonly hb_subset_input_set: (input: number, kind: number) => number;
  readonly hb_subset_input_set_flags: (input: number, flags: number) => void;
  readonly hb_subset_input_unicode_set: (input: number) => number;
  readonly hb_subset_or_fail: (face: number, input: number) => number;
}

const harfbuzzSchema = z.custom<HarfBuzz>(
  (module) => typeof module === "object" && module !== null && "hb_subset_or_fail" in module,
  "It has no subsetter",
);

// From HarfBuzz's hb-subset.h.
// Leave out its flag 0x4, which unpacks shared outlines to compress better: on a variable font it loses
// which set of variations a glyph uses, and draws the accented letters of Source Sans wrongly.
const FLAGS = { noHinting: 0x1, notdefOutline: 0x40 };
const SETS = { nameId: 4, layoutFeature: 6 };
const WRITABLE = 2;

export interface FontCut {
  readonly unicodes: Iterable<number>;
  /** OpenType layout features to keep. Every other one is dropped. */
  readonly features: readonly string[];
  /** Name records to keep beyond the ones HarfBuzz always does. */
  readonly names?: readonly number[];
  /** Variable axes to fix at one value, which leaves a static font. */
  readonly axes?: Readonly<Record<string, number>>;
}

function tag(name: string) {
  return new DataView(new TextEncoder().encode(name).buffer).getUint32(0);
}

async function loadHarfBuzz() {
  const { instance } = await WebAssembly.instantiate(await readFile(subsetter));
  const harfbuzz = read(harfbuzzSchema, instance.exports, "HarfBuzz's module");
  harfbuzz._initialize();
  return harfbuzz;
}

let loaded: Promise<HarfBuzz> | undefined;

/** Cuts an uncompressed font down to the characters and features asked for. */
export async function subsetFont(font: Uint8Array, cut: FontCut): Promise<Uint8Array> {
  const hb = await (loaded ??= loadHarfBuzz());
  const pointer = hb.malloc(font.length);
  new Uint8Array(hb.memory.buffer, pointer, font.length).set(font);
  const blob = hb.hb_blob_create(pointer, font.length, WRITABLE, 0, 0);
  const face = hb.hb_face_create(blob, 0);
  hb.hb_blob_destroy(blob);
  const input = hb.hb_subset_input_create_or_fail();
  try {
    if (!input) throw new Error("HarfBuzz could not start a subset");
    hb.hb_subset_input_set_flags(input, FLAGS.noHinting | FLAGS.notdefOutline);
    const unicodes = hb.hb_subset_input_unicode_set(input);
    for (const unicode of cut.unicodes) hb.hb_set_add(unicodes, unicode);
    const features = hb.hb_subset_input_set(input, SETS.layoutFeature);
    hb.hb_set_clear(features);
    for (const feature of cut.features) hb.hb_set_add(features, tag(feature));
    const names = hb.hb_subset_input_set(input, SETS.nameId);
    for (const name of cut.names ?? []) hb.hb_set_add(names, name);
    for (const [axis, value] of Object.entries(cut.axes ?? {})) {
      if (!hb.hb_subset_input_pin_axis_location(input, face, tag(axis), value)) {
        throw new Error(`The font has no ${axis} axis to fix`);
      }
    }
    const subset = hb.hb_subset_or_fail(face, input);
    if (!subset) throw new Error("HarfBuzz could not subset the font");
    const result = hb.hb_face_reference_blob(subset);
    const start = hb.hb_blob_get_data(result, 0);
    const bytes = new Uint8Array(hb.memory.buffer, start, hb.hb_blob_get_length(result)).slice();
    hb.hb_blob_destroy(result);
    hb.hb_face_destroy(subset);
    return bytes;
  } finally {
    if (input) hb.hb_subset_input_destroy(input);
    hb.hb_face_destroy(face);
    hb.free(pointer);
  }
}
