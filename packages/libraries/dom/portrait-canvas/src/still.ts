import type { Story } from "@bradenm/portrait-dots/story";

import type { Scene } from "./portrait-renderer";

/** The drawing before anything has happened to it, which is also what the page shows before it can move. */
export function stillScene(story: Story | undefined): Scene {
  return {
    time: story?.start ?? 0,
    eaten: 0,
    spoonGone: 0,
    sad: 0,
    life: 0,
    carry: 0,
    ring: { x: 0, y: 0, age: 0, push: 0 },
  };
}
