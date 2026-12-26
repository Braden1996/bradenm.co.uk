import { growDots, type GrownDots } from "@bradenm/portrait-dots/grow-dots";
import type { Story } from "@bradenm/portrait-dots/story";
import { readSheet } from "@bradenm/portrait-dots/story-sheet";

/** Where the files that `bun cli portrait prepare` writes are served from. */
export interface FigureFiles {
  /** Outlines, movement, and the dots of what is carried. */
  readonly sheet: string;
  readonly body: string;
  /** What a picture with a story has besides. */
  readonly story?:
    | {
        readonly plan: Story;
        readonly mouth: string;
        readonly arm: string;
        readonly cup: string;
        readonly ending: string;
      }
    | undefined;
}

/** The figure, ready to draw. */
export interface Figure {
  readonly dots: GrownDots;
  readonly story?:
    | {
        readonly plan: Story;
        readonly motion: Int16Array;
        readonly arm: ImageBitmap;
        readonly cup: ImageBitmap;
        readonly ending: ImageBitmap;
      }
    | undefined;
}

async function open(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The portrait needs ${url}, which answered ${response.status}`);
  return response;
}

const readPicture = async (url: string) => createImageBitmap(await (await open(url)).blob());

/** How dark each pixel of a grey picture is. */
async function readTone(url: string) {
  const picture = await readPicture(url);
  const { height, width } = picture;
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("The portrait needs a canvas to read its pictures with");
  context.drawImage(picture, 0, 0);
  picture.close();
  const { data } = context.getImageData(0, 0, width, height);
  return Uint8Array.from({ length: width * height }, (_, pixel) => data[pixel * 4] ?? 0);
}

/** Fetches the figure's files and grows its dots. That takes a third of a second, so it belongs in a worker. */
export async function readFigure({ body, sheet, story }: FigureFiles): Promise<Figure> {
  const [bytes, bodyTone, extras] = await Promise.all([
    open(sheet).then((response) => response.arrayBuffer()),
    readTone(body),
    story &&
      Promise.all([readTone(story.mouth), readPicture(story.arm), readPicture(story.cup), readPicture(story.ending)]),
  ]);
  const read = readSheet(new Uint8Array(bytes));
  if (!story || !extras) return { dots: growDots({ body: bodyTone }, read) };
  const [mouth, arm, cup, ending] = extras;
  return {
    dots: growDots({ body: bodyTone, mouth: { tone: mouth, rect: story.plan.mouth.rect } }, read),
    story: { plan: story.plan, motion: read.motion, arm, cup, ending },
  };
}
