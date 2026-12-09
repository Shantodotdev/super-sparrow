import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { setTreeWidth, type ReviewStore } from "../../lib/pr-review-store";

const MIN_WIDTH = 220;
const MAX_WIDTH = 720;
const MIN_DIFF_WIDTH = 420;
const KEY_STEP = 16;

/** Keeps a width inside the range the tree can take while leaving room for the diff. */
function clampWidth(width: number): number {
  const most = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - MIN_DIFF_WIDTH));
  return Math.round(Math.min(most, Math.max(MIN_WIDTH, width)));
}

/**
 * The file tree's right edge as a drag handle. Dragging or the arrow keys set the tree's width,
 * which is remembered; a double click goes back to the width that fits the file names.
 */
export function TreeResizeHandle({
  tree,
  store,
}: {
  tree: RefObject<HTMLElement | null>;
  store: ReviewStore;
}) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  const currentWidth = () => tree.current?.getBoundingClientRect().width ?? MIN_WIDTH;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: currentWidth() };
    document.body.style.userSelect = "none";
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const width = clampWidth(drag.current.startWidth + event.clientX - drag.current.startX);
    setTreeWidth(store, width, false);
  };

  const onPointerUp = () => {
    if (!drag.current) return;
    drag.current = null;
    document.body.style.userSelect = "";
    setTreeWidth(store, store.getState().treeWidth, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP * 3 : KEY_STEP;
    if (event.key === "ArrowLeft") setTreeWidth(store, clampWidth(currentWidth() - step));
    else if (event.key === "ArrowRight") setTreeWidth(store, clampWidth(currentWidth() + step));
    else if (event.key === "Home") setTreeWidth(store, null);
    else return;
    event.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the file tree"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={Math.round(store.getState().treeWidth ?? currentWidth())}
      tabIndex={0}
      title="Drag to resize. Double-click to fit the file names."
      className="group absolute inset-y-0 right-0 z-20 w-[9px] translate-x-1/2 cursor-col-resize touch-none outline-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => setTreeWidth(store, null)}
      onKeyDown={onKeyDown}
    >
      <span className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded bg-transparent transition-colors group-hover:bg-[#426fff] group-focus-visible:bg-[#426fff] group-active:bg-[#6486ff]" />
    </div>
  );
}
