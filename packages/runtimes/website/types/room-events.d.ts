import type { AboutRoom } from "../src/features/about/lib/about-room";

declare global {
  interface DocumentEventMap {
    "site:room-change": CustomEvent<{ animated: boolean; room: AboutRoom; phase: "start" | "settled" }>;
  }
}
