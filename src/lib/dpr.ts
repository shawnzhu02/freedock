/** Calls `cb` whenever the window's device pixel ratio changes: the window moved to a monitor with
 *  another scale, or the user changed the scale. Nothing else tells a page this: when its size in
 *  CSS px stays the same, no resize event or ResizeObserver fires, and anything drawn or measured in
 *  physical px (the glass canvas, the dock's fitted width) would keep the old monitor's numbers.
 *  Returns a function that stops listening. */
export function onDprChange(cb: () => void): () => void {
  let mq: MediaQueryList | null = null;
  let stopped = false;
  const changed = () => {
    arm();
    cb();
  };
  // A media query matches one ratio only, so it is set up again for the new ratio after each change.
  const arm = () => {
    mq?.removeEventListener("change", changed);
    if (stopped) return;
    mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq.addEventListener("change", changed);
  };
  arm();
  return () => {
    stopped = true;
    mq?.removeEventListener("change", changed);
  };
}
