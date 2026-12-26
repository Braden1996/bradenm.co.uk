import type { AboutRoom, RoomCarry } from "../src/features/about/lib/about-room";

declare global {
  interface DocumentEventMap {
    "site:room-change": CustomEvent<{
      animated: boolean;
      room: AboutRoom;
      phase: "start" | "settled";
      /** While a change starts, the portrait answers here if its dots will carry the reader over. */
      carryOver?: (carry: RoomCarry) => void;
    }>;
  }
}
