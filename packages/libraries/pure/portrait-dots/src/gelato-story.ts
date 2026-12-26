import type { Story } from "./story";

/** Braden eats a cup of gelato, runs out, and minds. Measured by hand on `images/source/portrait/portrait.png`. */
export const gelatoStory: Story = {
  length: 5.6,
  start: 1.1,
  servings: 5,
  arm: {
    rect: [72, 500, 560, 300],
    poses: [0.5, 1.1, 1.95, 2.25, 2.62, 3.02, 3.4, 5.05],
    elbow: [150, 730],
    along: [0.9398, -0.3417],
    joints: [0, 130, 255, 350],
  },
  spoon: {
    grip: [407, 549],
    bowl: [483, 537],
    scoopAt: [650, 527],
    slide: { distance: 20, angle: 0.1566 },
    deeper: { move: [30, 34], turn: 0.62, out: [0.3, 0.95], back: [4.75, 5.5] },
    loaded: [0.05, 0.45, 2.62, 2.86],
  },
  head: {
    centre: [530, 225],
    size: [170, 185],
    pivot: [530, 200],
    move: [-2.5, 10.7, 0.021],
    times: [2, 2.62, 3, 3.75],
  },
  mouth: { rect: [380, 110, 310, 300], times: [2.25, 2.6, 3.9, 4.7] },
  cup: {
    rect: [576, 524, 280, 264],
    wall: { centre: [715.5, 690.8], along: [0.9933, 0.1155], size: [86, 33] },
    lastStage: [
      [788, 552],
      [828, 552],
      [812, 655],
      [752, 662],
    ],
  },
  ending: { rect: [364, 14, 336, 446] },
};
