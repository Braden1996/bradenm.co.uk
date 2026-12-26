import type { PortraitArtwork } from "@bradenm/portrait-canvas/portrait-renderer";
import type { Figure } from "@bradenm/portrait-canvas/read-figure";
import { frontAboutStrokes, onStage, rearAboutBlocks } from "@bradenm/portrait-dots/collage";

export interface LoadedArtwork extends PortraitArtwork {
  readonly images: Record<"green" | "blue" | "foot", HTMLImageElement>;
}

async function loadImage(source: string) {
  const image = new Image();
  image.src = source;
  await image.decode();
  return image;
}

function growFigure(signal: AbortSignal) {
  return new Promise<Figure>((resolve, reject) => {
    const worker = new Worker(new URL("./portrait-worker.effect.ts", import.meta.url), { type: "module" });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(new DOMException("The portrait is no longer wanted", "AbortError"));
    };
    worker.addEventListener("message", ({ data }: MessageEvent<Figure>) => {
      finish();
      resolve(data);
    });
    worker.addEventListener("error", (event) => {
      finish();
      reject(new Error(event.message || "The portrait's worker could not start"));
    });
    signal.addEventListener("abort", abort);
  });
}

/** Fetches everything that the live portrait is drawn from. The page already holds the paint at its foot. */
export async function loadPortraitArtwork(frame: HTMLElement, signal: AbortSignal): Promise<LoadedArtwork> {
  const { blueSrc, greenSrc } = frame.dataset;
  const footSrc = frame.querySelector<HTMLImageElement>(".about-portrait__block--foot")?.currentSrc;
  if (!greenSrc || !blueSrc || !footSrc) throw new Error("The portrait's paint is missing from the page");
  const [figure, green, blue, foot] = await Promise.all([
    growFigure(signal),
    loadImage(greenSrc),
    loadImage(blueSrc),
    loadImage(footSrc),
  ]);
  return {
    ...figure,
    images: { green, blue, foot },
    paint: {
      green: { image: green, rect: onStage(rearAboutBlocks.green) },
      blue: { image: blue, rect: onStage(rearAboutBlocks.blue) },
      foot: { image: foot, rect: onStage(frontAboutStrokes.foot) },
    },
  };
}
