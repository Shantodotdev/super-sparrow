import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Maximize2 } from "lucide-react";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { iconButtonClass, ViewerLoading, ViewerMessage } from "./viewer-ui";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const minZoom = 0.25;
const maxZoom = 4;
const zoomStep = 1.25;
const pageGap = 12;
const pagePadding = 16;

type PageSize = { width: number; height: number };

/** One page of a document, drawn onto a canvas the first time it scrolls near the viewport. */
function PdfPage({
  pdf,
  number,
  size,
  scale,
}: {
  pdf: PDFDocumentProxy;
  number: number;
  size: PageSize;
  scale: number;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  // Waits until the page is within a screen of the viewport before rendering it.
  useEffect(() => {
    const element = holder.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry?.isIntersecting ?? false),
      {
        rootMargin: "800px 0px",
      },
    );
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  // Draws the page at the current zoom and clears it again once it is far from the viewport.
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;

    if (!visible) {
      target.width = 0;
      target.height = 0;
      return;
    }

    let task: RenderTask | undefined;
    let canceled = false;

    void (async () => {
      const page = await pdf.getPage(number);
      if (canceled) return;

      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale });
      target.width = Math.floor(viewport.width * ratio);
      target.height = Math.floor(viewport.height * ratio);

      task = page.render({
        canvas: target,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      await task.promise;
    })().catch((error: unknown) => {
      if (error instanceof Error && error.name === "RenderingCancelledException") return;
      console.error(`Could not render PDF page ${number}`, error);
    });

    return () => {
      canceled = true;
      task?.cancel();
    };
  }, [pdf, number, scale, visible]);

  const width = size.width * scale;
  const height = size.height * scale;

  return (
    <div
      ref={holder}
      style={{ width, height }}
      className="relative mx-auto shrink-0 bg-white shadow-[0_2px_16px_#0008]"
      aria-label={`Page ${number}`}
    >
      <canvas ref={canvas} style={{ width, height }} className="block" />
    </div>
  );
}

/** A PDF, drawn page by page with zoom and fit-to-width. View only. */
export function PdfBody({ content }: { content: ArrayBuffer }) {
  const container = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [available, setAvailable] = useState(0);

  // Opens the document and measures every page so the scroll height is right before they render.
  useEffect(() => {
    let canceled = false;
    // The worker takes ownership of the buffer it is given, so it gets a copy.
    const task = pdfjs.getDocument({
      data: new Uint8Array(content.slice(0)),
    });

    void (async () => {
      const opened = await task.promise;
      const measured = await Promise.all(
        Array.from({ length: opened.numPages }, async (_, index) => {
          const { width, height } = (await opened.getPage(index + 1)).getViewport({ scale: 1 });
          return { width, height };
        }),
      );
      if (canceled) return;
      setPdf(opened);
      setSizes(measured);
    })().catch((failure: unknown) => {
      if (!canceled)
        setError(failure instanceof Error ? failure.message : "Could not open the PDF");
    });

    return () => {
      canceled = true;
      void task.destroy();
    };
  }, [content]);

  // Tracks the width the pages may use, for fit-to-width.
  useEffect(() => {
    const element = container.current;
    if (!element) return;

    const observer = new ResizeObserver(([entry]) => setAvailable(entry?.contentRect.width ?? 0));
    observer.observe(element);

    return () => observer.disconnect();
  }, [pdf]);

  if (error) return <ViewerMessage>Could not open this PDF: {error}</ViewerMessage>;
  if (!pdf) return <ViewerLoading label="Opening PDF" />;

  const widest = sizes.reduce((largest, size) => Math.max(largest, size.width), 1);
  const fitScale = Math.max(minZoom, (available - pagePadding * 2) / widest);
  const scale = zoom === "fit" ? fitScale : zoom;

  const zoomBy = (factor: number) =>
    setZoom(Math.min(maxZoom, Math.max(minZoom, Math.round(scale * factor * 100) / 100)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-[#222730] px-3 py-1.5 text-[13px] text-[#9ba9bc]">
        <button
          type="button"
          className={iconButtonClass}
          aria-label="Zoom out"
          title="Zoom out"
          disabled={scale <= minZoom}
          onClick={() => zoomBy(1 / zoomStep)}
        >
          <Minus size={15} aria-hidden="true" />
        </button>
        <span className="min-w-12 text-center tabular-nums">{Math.round(scale * 100)}%</span>
        <button
          type="button"
          className={iconButtonClass}
          aria-label="Zoom in"
          title="Zoom in"
          disabled={scale >= maxZoom}
          onClick={() => zoomBy(zoomStep)}
        >
          <Plus size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={iconButtonClass}
          aria-label="Fit to width"
          title="Fit to width"
          aria-pressed={zoom === "fit"}
          onClick={() => setZoom("fit")}
        >
          <Maximize2 size={15} aria-hidden="true" />
        </button>
        <span className="ml-auto">
          {pdf.numPages} {pdf.numPages === 1 ? "page" : "pages"}
        </span>
      </div>
      <div ref={container} className="min-h-0 flex-1 overflow-auto bg-[#080a0d]">
        <div
          className="flex w-max min-w-full flex-col"
          style={{ gap: pageGap, padding: pagePadding }}
        >
          {sizes.map((size, index) => (
            <PdfPage key={index} pdf={pdf} number={index + 1} size={size} scale={scale} />
          ))}
        </div>
      </div>
    </div>
  );
}
