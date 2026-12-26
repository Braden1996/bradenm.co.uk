import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import sharp from "sharp";
import { z } from "zod";

import { read } from "../command-line/command";
import { replaceFile } from "../command-line/files";
import { runProgram } from "../command-line/run-program";

/** A picture's own size, four bytes to a pixel. */
export interface Cutout {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/*
 * BiRefNet's light model (MIT) finds what a photo is of. It and the program that runs it come to half a gigabyte
 * for a command that is rarely used, so they are fetched the first time and kept out of the repository's packages.
 */
const RUNTIME = "onnxruntime-node@1.31.1";
const MODEL = {
  url: "https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model.onnx",
  sha256: "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333",
};
const SIZE = 1024;
/** The colours the model was taught with: their average and how far they spread. */
const MEAN = [0.485, 0.456, 0.406] as const;
const SPREAD = [0.229, 0.224, 0.225] as const;

interface Session {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run: (inputs: Record<string, unknown>) => Promise<unknown>;
}
interface Runtime {
  readonly InferenceSession: { create: (model: string) => Promise<Session> };
  readonly Tensor: new (type: "float32", data: Float32Array, shape: readonly number[]) => unknown;
}
const runtimeSchema = z.object({
  default: z.custom<Runtime>(
    (value) => typeof value === "object" && value !== null && "InferenceSession" in value && "Tensor" in value,
  ),
});
const answerSchema = z.record(z.string(), z.object({ data: z.instanceof(Float32Array) }));

async function fetchModel(file: string) {
  if (await Bun.file(file).exists()) return;
  console.log("Fetching the model that finds the figure, 224 MB");
  const response = await fetch(MODEL.url);
  if (!response.ok) throw new Error(`The model could not be downloaded: ${response.status}`);
  const model = new Uint8Array(await response.arrayBuffer());
  const digest = createHash("sha256").update(model).digest("hex");
  if (digest !== MODEL.sha256) throw new Error(`The model is not the file this script expects: ${digest}`);
  await replaceFile(file, model);
}

async function loadModel() {
  const store = path.join(os.homedir(), ".cache", "bradenm.co.uk", "cut-out");
  await mkdir(store, { recursive: true });
  const model = path.join(store, "birefnet-lite.onnx");
  await fetchModel(model);
  const runtime = path.join(store, "node_modules", "onnxruntime-node", "dist", "index.js");
  if (!(await Bun.file(runtime).exists())) {
    await replaceFile(path.join(store, "package.json"), "{}\n");
    await runProgram(["bun", "add", "--exact", RUNTIME], store);
  }
  const { default: onnx } = read(runtimeSchema, await import(runtime), "onnxruntime-node");
  return { onnx, session: await onnx.InferenceSession.create(model) };
}

/** Takes the background out of a photo. */
export async function cutOut(file: string): Promise<Cutout> {
  const photo = sharp(file).rotate().toColourspace("srgb").removeAlpha();
  const { data, info } = await photo.clone().raw().toBuffer({ resolveWithObject: true });
  const square = await photo.clone().resize(SIZE, SIZE, { fit: "fill" }).raw().toBuffer();
  const input = new Float32Array(3 * SIZE * SIZE);
  for (let pixel = 0; pixel < SIZE * SIZE; pixel += 1) {
    for (const [channel, mean] of MEAN.entries()) {
      input[channel * SIZE * SIZE + pixel] = ((square[pixel * 3 + channel] ?? 0) / 255 - mean) / (SPREAD[channel] ?? 1);
    }
  }
  const { onnx, session } = await loadModel();
  const [name = "input_image"] = session.inputNames;
  const outputs = await session.run({ [name]: new onnx.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
  const answer = read(answerSchema, outputs, "The model's answer")[session.outputNames.at(-1) ?? ""]?.data;
  if (!answer) throw new Error("The model gave no answer");
  // Some exports of the model finish with this step and some leave it to the reader.
  const finished = answer.every((value) => value >= 0 && value <= 1.01);
  const cover = Uint8Array.from(answer, (value) => 255 * (finished ? value : 1 / (1 + Math.exp(-value))));
  const alpha = await sharp(cover, { raw: { width: SIZE, height: SIZE, channels: 1 } })
    .resize(info.width, info.height, { fit: "fill" })
    .greyscale()
    .raw()
    .toBuffer();
  const rgba = new Uint8Array(info.width * info.height * 4);
  for (let pixel = 0; pixel < info.width * info.height; pixel += 1) {
    rgba.set(data.subarray(pixel * 3, pixel * 3 + 3), pixel * 4);
    rgba[pixel * 4 + 3] = alpha[pixel] ?? 0;
  }
  return { rgba, width: info.width, height: info.height };
}
