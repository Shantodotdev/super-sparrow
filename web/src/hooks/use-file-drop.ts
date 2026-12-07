import { useRef, useState, type DragEvent } from "react";
import { desktopDroppedFiles, dragHasFiles, transferredFiles } from "../lib/attachments";

/**
 * Makes an element take dropped files. Spread `handlers` on it; `dragging` is true while files
 * are held over it. Drags that carry text or links are left alone. `onError` hears when the
 * desktop app cannot read a dropped file.
 */
export function useFileDrop(
  onFiles: (files: File[]) => void,
  disabled = false,
  onError?: (message: string) => void,
) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const accepts = (event: DragEvent) => !disabled && dragHasFiles(event.dataTransfer);

  const handlers = {
    onDragEnter: (event: DragEvent) => {
      if (!accepts(event)) return;
      depth.current += 1;
      setDragging(true);
    },
    onDragOver: (event: DragEvent) => {
      if (!accepts(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (event: DragEvent) => {
      if (!accepts(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (!accepts(event)) return;
      event.preventDefault();
      depth.current = 0;
      setDragging(false);
      const files = transferredFiles(event.dataTransfer);
      if (files.length > 0) {
        onFiles(files);
        return;
      }

      // The Linux desktop webview drops files without their contents.
      desktopDroppedFiles().then(
        (dropped) =>
          dropped.length > 0
            ? onFiles(dropped)
            : onError?.("Couldn't read the dropped files. Use Add files instead."),
        (error: unknown) => onError?.(error instanceof Error ? error.message : String(error)),
      );
    },
  };

  return { dragging, handlers };
}
