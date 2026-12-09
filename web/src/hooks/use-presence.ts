import { useLayoutEffect, useState } from "react";

/**
 * Keeps something mounted for `duration` ms after `open` turns false so its exit can play.
 * `present` says whether to render it; `closing` says it is on its way out.
 */
export function usePresence(open: boolean, duration: number) {
  const [present, setPresent] = useState(open);

  useLayoutEffect(() => {
    if (open) {
      setPresent(true);
      return;
    }
    if (!present) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setPresent(false), reducedMotion ? 0 : duration);
    return () => window.clearTimeout(timer);
  }, [open, present, duration]);

  return { present: open || present, closing: !open };
}
