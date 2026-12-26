import type { Rect } from "@bradenm/portrait-dots/frame";

import { STAGE_HEIGHT, STAGE_WIDTH } from "./look";
import { createPortraitRenderer } from "./portrait-renderer";
import { readFigure } from "./read-figure";
import { stillScene } from "./still";

async function readPaint(url: string, rect: Rect) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return { image, rect };
}

/** Draws the still exactly as the live portrait first draws itself, so that the page can swap one for the other. */
window.drawPortraitPoster = async ({ files, green, blue, scale }) => {
  const canvas = document.createElement("canvas");
  canvas.width = STAGE_WIDTH * scale;
  canvas.height = STAGE_HEIGHT * scale;
  const [figure, greenPaint, bluePaint] = await Promise.all([
    readFigure(files),
    readPaint(green.url, green.rect),
    readPaint(blue.url, blue.rect),
  ]);
  const renderer = await createPortraitRenderer(canvas, { ...figure, paint: { green: greenPaint, blue: bluePaint } });
  if (!renderer) throw new Error("This browser cannot draw the portrait");
  renderer.draw(stillScene(figure.story?.plan), 1 / 60);
  // Read in the same task as it was drawn, while the canvas still holds it.
  return canvas.toDataURL("image/png");
};
