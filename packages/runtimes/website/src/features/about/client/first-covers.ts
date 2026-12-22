import { detach } from "@bradenm/browser-kit/detach";

/** The longest the shelf's controls wait on a slow cover, in milliseconds. */
const PATIENCE = 1500;

/**
 * On a phone the covers are the page, and the scripts would share its connection with them.
 * Resolve once the first screen of covers is up, or as soon as the reader touches anything.
 * Until then every book still opens: the server wrote each one its own note.
 */
export async function firstCoversShown(room: HTMLElement) {
  if (!matchMedia("(max-width: 760px)").matches) return;
  const covers = [...room.querySelectorAll<HTMLImageElement>(".atlas-book__mobile img")];
  const below = covers.findIndex((cover) => cover.getBoundingClientRect().top >= innerHeight);
  const first = below < 0 ? covers : covers.slice(0, below);
  const settled = new AbortController();
  await new Promise<void>((resolve) => {
    const done = () => {
      resolve();
    };
    // Decoded is not yet painted: let the frame that shows them go by.
    const painted = () => {
      requestAnimationFrame(() => {
        setTimeout(done);
      });
    };
    detach(Promise.allSettled(first.map((cover) => cover.decode())).then(painted));
    setTimeout(done, PATIENCE);
    for (const intent of ["pointerdown", "keydown", "focusin"]) {
      document.addEventListener(intent, done, { capture: true, signal: settled.signal });
    }
  });
  settled.abort();
}
