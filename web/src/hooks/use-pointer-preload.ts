import { useEffect, useRef } from "react";
import { useRouter } from "@tanstack/react-router";

const intentDelay = 120;

type IssueTarget = { projectSlug: string; issue: string };

/**
 * Preloads an issue page once the pointer really moves over its row and rests there briefly.
 * Router "intent" preloading fires on mouseenter, which the desktop webview also sends as rows
 * slide under a still cursor while scrolling. A long list then loaded every issue it passed,
 * about eight requests each, and scrolling lagged. Use it with `preload={false}` on the link.
 */
export function useIssuePointerPreload() {
  const router = useRouter();
  const timer = useRef(0);
  const loaded = useRef("");

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (target: IssueTarget) => ({
    onPointerMove: (event: { movementX: number; movementY: number }) => {
      if ((!event.movementX && !event.movementY) || timer.current) return;
      if (loaded.current === target.issue) return;
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        loaded.current = target.issue;
        void router
          .preloadRoute({ to: "/$projectSlug/issues/$issue", params: target })
          .catch(() => undefined);
      }, intentDelay);
    },
    onPointerLeave: () => {
      window.clearTimeout(timer.current);
      timer.current = 0;
    },
  });
}
