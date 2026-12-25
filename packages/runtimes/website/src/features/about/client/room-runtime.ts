import type { AboutRoom } from "../lib/about-room";

const shelfModules = () =>
  Promise.all([import("../../bookshelf/client/bookshelf"), import("../../../components/client/search-bars")]);
const letterModules = () =>
  Promise.all([import("./about-portrait-loader"), import("./signature-dog"), import("./career-popover")]);

/** Fetch what a room will need, without starting any of it. */
export function loadRoomRuntime(room: AboutRoom): Promise<unknown> {
  return room === "bookshelf" ? shelfModules() : letterModules();
}

/** Mount known code explicitly; scripts in a fetched room stay inert. */
export async function mountRoomRuntime(room: AboutRoom, element: HTMLElement, isCurrent: () => boolean = () => true) {
  if (room === "bookshelf") {
    const [{ mountBookshelf }, { initializeSearchBars }] = await shelfModules();
    if (!element.isConnected || !isCurrent()) return;
    const shelf = element.querySelector<HTMLElement>("[data-bookshelf-root]");
    initializeSearchBars();
    if (shelf) mountBookshelf(shelf);
  } else {
    const [{ bindVisiblePortraitLifecycle }, { bindSignatureDogLifecycle }, { bindCareerPopoverLifecycle }] =
      await letterModules();
    // Imports cannot be aborted. A superseded request may finish downloading,
    // but it must not attach listeners or start work in an inactive room.
    if (!element.isConnected || !isCurrent()) return;
    bindVisiblePortraitLifecycle();
    bindSignatureDogLifecycle();
    bindCareerPopoverLifecycle();
  }
}
