import { readFigure } from "@bradenm/portrait-canvas/read-figure";
import { gelatoStory } from "@bradenm/portrait-dots/gelato-story";

import arm from "../../../images/about-portrait/arm.avif?url";
import body from "../../../images/about-portrait/body.avif?url";
import cup from "../../../images/about-portrait/cup.avif?url";
import ending from "../../../images/about-portrait/ending.avif?url";
import sheet from "../../../images/about-portrait/figure.bin?url";
import mouth from "../../../images/about-portrait/mouth.avif?url";

/** Grows the portrait's dots away from the page, which would otherwise stand still for a third of a second. */
async function grow() {
  const figure = await readFigure({ sheet, body, story: { plan: gelatoStory, mouth, arm, cup, ending } });
  const { dots, story } = figure;
  const pictures = story ? [story.motion.buffer, story.arm, story.cup, story.ending] : [];
  self.postMessage(figure, { transfer: [dots.dots.buffer, dots.picture.buffer, dots.shapes.buffer, ...pictures] });
}

// Passed on to the page, which hears of an error in a worker but not of a promise that failed in one.
grow().catch(reportError);
