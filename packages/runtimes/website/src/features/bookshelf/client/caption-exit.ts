/** The words leave ahead of the book, so it travels back to the shelf on its own. */
export function dismissCaption(caption: HTMLElement) {
  const animation = caption.animate(
    [
      { opacity: 1, transform: "translateY(0)" },
      { opacity: 0, transform: "translateY(12px)" },
    ],
    { duration: 140, easing: "ease-in", fill: "forwards" },
  );
  return {
    finished: animation.finished.then(
      () => undefined,
      () => undefined,
    ),
    cancel: () => {
      animation.cancel();
    },
  };
}
