/**
 * Lets a promise run on its own. Nothing waits for it, but a failure still reaches the
 * browser's error reporting instead of vanishing.
 */
export function detach(work: Promise<unknown>): void {
  work.catch((error: unknown) => {
    reportError(error);
  });
}
