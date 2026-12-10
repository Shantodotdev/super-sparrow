import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

const KEY_STEP = 16;

/**
 * A pane's right edge as a drag handle. Dragging or the arrow keys set the pane's width, kept
 * between `min` and `max` while leaving `rest` pixels for what is beside it; a double click or Home
 * goes back to the default width. `onResize` is called with `persist` false while a drag is going.
 */
export function ResizeHandle({
  pane,
  width,
  min,
  max,
  rest,
  label,
  title,
  className = "",
  onResize,
}: {
  pane: RefObject<HTMLElement | null>;
  width: number | null;
  min: number;
  max: number;
  rest: number;
  label: string;
  title: string;
  className?: string;
  onResize: (width: number | null, persist: boolean) => void;
}) {
  const drag = useRef<{ startX: number; startWidth: number; width: number } | null>(null);

  const currentWidth = () => pane.current?.getBoundingClientRect().width ?? min;

  const clamp = (next: number) => {
    const space = pane.current?.parentElement?.clientWidth ?? window.innerWidth;
    const most = Math.max(min, Math.min(max, space - rest));
    return Math.round(Math.min(most, Math.max(min, next)));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Without this the browser starts a text selection and highlights the file names.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    const startWidth = currentWidth();
    drag.current = { startX: event.clientX, startWidth, width: startWidth };
    document.body.style.userSelect = "none";
    document.body.style.webkitUserSelect = "none";
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current.width = clamp(drag.current.startWidth + event.clientX - drag.current.startX);
    onResize(drag.current.width, false);
  };

  const onPointerUp = () => {
    if (!drag.current) return;
    const { startWidth, width: last } = drag.current;
    drag.current = null;
    document.body.style.userSelect = "";
    document.body.style.webkitUserSelect = "";
    // A click without a drag leaves the width as it was.
    if (last !== startWidth) onResize(last, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP * 3 : KEY_STEP;
    if (event.key === "ArrowLeft") onResize(clamp(currentWidth() - step), true);
    else if (event.key === "ArrowRight") onResize(clamp(currentWidth() + step), true);
    else if (event.key === "Home") onResize(null, true);
    else return;
    event.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(width ?? currentWidth())}
      tabIndex={0}
      title={title}
      className={`group absolute inset-y-0 right-0 z-20 w-[9px] translate-x-1/2 cursor-col-resize touch-none outline-none select-none ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onMouseDown={(event) => event.preventDefault()}
      onDoubleClick={() => onResize(null, true)}
      onKeyDown={onKeyDown}
    >
      <span className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded bg-transparent transition-colors group-hover:bg-[#426fff] group-focus-visible:bg-[#426fff] group-active:bg-[#6486ff]" />
    </div>
  );
}
