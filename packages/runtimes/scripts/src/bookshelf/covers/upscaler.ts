import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import * as tf from "@tensorflow/tfjs-core";

import type { RawImage } from "./page-curl";

/*
 * Real-ESRGAN's general model (BSD-3): a stack of 3×3 convolutions whose output
 * is added to the enlarged scan. The sharp model and its noise-keeping twin are
 * mixed evenly, which gives sharper lettering without waxy paper.
 */
export const MODEL = "realesr-general-x4v3";
export const SCALE = 4;
const RELEASE = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/";
const WEIGHTS = {
  "realesr-general-x4v3.pth": "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292",
  "realesr-general-wdn-x4v3.pth": "1641f8c4464b9f097c9fdda5589273713f67cf59f3d909e0bd688f0cee269dca",
};
const KERNEL = 3;

/**
 * The numbers in a PyTorch checkpoint, in the order they were saved. A checkpoint is an uncompressed
 * zip with one file for each tensor, `data/0` onwards. The pickle beside them, which could run code, is never read.
 */
function readCheckpoint(archive: Uint8Array): Float32Array[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let end = archive.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("The checkpoint is not a zip archive");
  const tensors: Float32Array[] = [];
  let entry = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    const size = view.getUint32(entry + 24, true);
    const nameLength = view.getUint16(entry + 28, true);
    const local = view.getUint32(entry + 42, true);
    const name = new TextDecoder().decode(archive.subarray(entry + 46, entry + 46 + nameLength));
    const index = name.match(/\/data\/(\d+)$/)?.[1];
    if (index !== undefined) {
      if (view.getUint16(entry + 10, true) !== 0) throw new Error(`${name} is compressed`);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      tensors[Number(index)] = new Float32Array(archive.slice(start, start + size).buffer);
    }
    entry += 46 + nameLength + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true);
  }
  return tensors;
}

async function fetchCheckpoint(name: string, expected: string) {
  const response = await fetch(RELEASE + name, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${name} could not be downloaded: ${response.status}`);
  const archive = new Uint8Array(await response.arrayBuffer());
  const digest = createHash("sha256").update(archive).digest("hex");
  if (digest !== expected) throw new Error(`${name} is not the file this script expects: ${digest}`);
  return readCheckpoint(archive);
}

interface Layer {
  readonly weight: tf.Tensor4D;
  readonly bias: tf.Tensor1D;
  /** How far each channel lets negative values through. The last layer has no such step. */
  readonly slope: tf.Tensor4D | undefined;
}

/** One layer, from the weight, bias and slope PyTorch saved for it. PyTorch puts a weight's channels first. */
function toLayer([weight, bias, slope]: Float32Array[], inputs: number): Layer {
  if (!weight || !bias || weight.length !== bias.length * inputs * KERNEL * KERNEL) {
    throw new Error("The checkpoint does not hold the layers this script expects");
  }
  return {
    weight: tf.tidy(() => tf.transpose(tf.tensor4d(weight, [bias.length, inputs, KERNEL, KERNEL]), [2, 3, 1, 0])),
    bias: tf.tensor1d(bias),
    slope: slope && tf.tensor4d(slope, [1, 1, 1, slope.length]),
  };
}

function toLayers(tensors: Float32Array[]): Layer[] {
  const layers: Layer[] = [];
  for (let at = 0; at < tensors.length; at += 3) {
    layers.push(toLayer(tensors.slice(at, at + 3), layers.at(-1)?.bias.size ?? 3));
  }
  return layers;
}

/** Puts a picture through one layer, and lets the picture go. */
function draw(picture: tf.Tensor4D, { weight, bias, slope }: Layer): tf.Tensor4D {
  const next = tf.tidy(() => {
    const drawn = tf.add<tf.Tensor4D>(tf.conv2d(picture, weight, 1, "same"), bias);
    return slope ? tf.prelu(drawn, slope) : drawn;
  });
  picture.dispose();
  return next;
}

/** Loads the model and answers with a function that redraws a picture at four times its size. */
export async function loadUpscaler(): Promise<(scan: RawImage) => Promise<RawImage>> {
  setWasmPaths(
    `${path.dirname(fileURLToPath(import.meta.resolve("@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm")))}/`,
  );
  await tf.setBackend("wasm");
  await tf.ready();
  const [sharp, noisy] = await Promise.all(Object.entries(WEIGHTS).map(([name, hash]) => fetchCheckpoint(name, hash)));
  const mixed = sharp?.map((tensor, index) =>
    tensor.map((value, at) => (value + (noisy?.[index]?.[at] ?? Number.NaN)) / 2),
  );
  const layers = toLayers(mixed ?? []);
  return async ({ data, width, height, channels }) => {
    if (channels !== 3) throw new Error(`Expected three channels, not ${channels}`);
    const scan = tf.tidy(() => tf.div<tf.Tensor4D>(tf.tensor4d(data, [1, height, width, 3], "float32"), 255));
    const detail = layers.reduce(draw, scan.clone());
    const print = tf.tidy(() => {
      // PyTorch keeps the sixteen parts of a pixel together for each colour; TensorFlow wants colours together.
      const parts = tf.transpose(tf.reshape(detail, [height, width, 3, SCALE * SCALE]), [0, 1, 3, 2]);
      const packed = tf.reshape<tf.Rank.R4>(parts, [1, height, width, 3 * SCALE * SCALE]);
      const enlarged = tf.image.resizeNearestNeighbor(scan, [height * SCALE, width * SCALE]);
      const sum = tf.add(tf.depthToSpace(packed, SCALE, "NHWC"), enlarged);
      return tf.floor(tf.add(tf.mul(tf.clipByValue(sum, 0, 1), 255), 0.5));
    });
    const drawn = Uint8Array.from(await print.data());
    tf.dispose([detail, scan, print]);
    return { data: drawn, width: width * SCALE, height: height * SCALE, channels: 3 };
  };
}
