import { useEffect, useRef, useState } from "react";
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { Check, ChevronsDown, Loader2, Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";
import { SharePdf } from "./share-pdf";
import { cn } from "@/lib/utils";

// Legacy build so the reader also works on older phone browsers.
GlobalWorkerOptions.workerSrc = workerUrl;

type PageSize = { w: number; h: number };

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const MIN_ZOOM = ZOOMS[0];
const MAX_ZOOM = ZOOMS[ZOOMS.length - 1];
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
// Padding of the scroll box (p-3), so pinch points line up with the pages.
const PAD = 12;
// Keeps very zoomed pages from making canvases too big for phones to draw.
const MAX_CANVAS_PIXELS = 12_000_000;

function Page({ doc, n, size, width }: { doc: PDFDocumentProxy; n: number; size: PageSize; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const height = Math.round((size.h / size.w) * width);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !ref.current || !width) return;
    let cancelled = false;
    let task: { cancel: () => void } | null = null;
    void doc.getPage(n).then((page) => {
      if (cancelled || !ref.current) return;
      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssH = (size.h / size.w) * width;
      if (width * cssH * dpr * dpr > MAX_CANVAS_PIXELS) dpr = Math.sqrt(MAX_CANVAS_PIXELS / (width * cssH));
      const viewport = page.getViewport({ scale: (width / size.w) * dpr });
      const canvas = ref.current;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const t = page.render({ canvas, viewport });
      task = t;
      t.promise.catch(() => undefined);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, doc, n, width, size.w]);

  return <canvas ref={ref} data-page={n} style={{ width, height }} className="block bg-white shadow-sm" />;
}

/**
 * Shows a PDF page by page inside its own scroll box and reports once the reader has scrolled to the last page's end.
 */
export function PdfScroller({ url, onReachedEnd, onFail, testId, shareName }: { shareName?: string; url: string; onReachedEnd: () => void; onFail: () => void; testId?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(1);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [full, setFull] = useState(false);
  const outer = useRef<HTMLDivElement>(null);
  const prevZoom = useRef(1);
  const pages = useRef<HTMLDivElement>(null);
  // Point (inside the visible box) that should stay put after the next zoom; the box centre when unset.
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;

  useEffect(() => {
    let alive = true;
    const task = getDocument({ url, withCredentials: true });
    task.promise
      .then(async (d) => {
        const s: PageSize[] = [];
        for (let i = 1; i <= d.numPages; i++) {
          const vp = (await d.getPage(i)).getViewport({ scale: 1 });
          s.push({ w: vp.width, h: vp.height });
        }
        if (alive) {
          setSizes(s);
          setDoc(d);
        }
      })
      .catch(() => {
        if (alive) {
          setFailed(true);
          onFail();
        }
      });
    return () => {
      alive = false;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, Math.min(el.clientWidth - 24, full ? 1000 : Infinity))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [full]);

  // Keep the reader on the same spot of the page when zooming.
  useEffect(() => {
    const el = box.current;
    const ratio = zoom / prevZoom.current;
    prevZoom.current = zoom;
    const a = anchor.current ?? { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 };
    anchor.current = null;
    if (!el || ratio === 1) return;
    const top = (el.scrollTop + a.y - PAD) * ratio + PAD - a.y;
    const left = (el.scrollLeft + a.x - PAD) * ratio + PAD - a.x;
    requestAnimationFrame(() => {
      el.scrollTop = Math.max(0, top);
      el.scrollLeft = Math.max(0, left);
    });
  }, [zoom]);

  // Two-finger pinch on phones, and Ctrl + scroll / trackpad pinch on computers.
  // While the fingers move the pages are only stretched (fast); they are redrawn sharp when the gesture ends.
  useEffect(() => {
    const el = box.current;
    if (!el || !doc) return;
    let start: { dist: number; x: number; y: number } | null = null;
    let scale = 1;
    let wheelTimer: number | undefined;

    const preview = (x: number, y: number) => {
      const p = pages.current;
      if (!p) return;
      const z = clampZoom(zoomRef.current * scale);
      scale = z / zoomRef.current;
      p.style.transformOrigin = `${el.scrollLeft + x - PAD}px ${el.scrollTop + y - PAD}px`;
      p.style.transform = `scale(${scale})`;
    };
    const commit = (x: number, y: number) => {
      const p = pages.current;
      if (p) p.style.transform = "";
      const z = clampZoom(zoomRef.current * scale);
      scale = 1;
      if (z !== zoomRef.current) {
        anchor.current = { x, y };
        setZoom(z);
      }
    };
    const local = (t: Touch) => {
      const r = el.getBoundingClientRect();
      return { x: t.clientX - r.left, y: t.clientY - r.top };
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const a = local(e.touches[0]);
      const b = local(e.touches[1]);
      start = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      scale = 1;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const a = local(e.touches[0]);
      const b = local(e.touches[1]);
      scale = Math.hypot(a.x - b.x, a.y - b.y) / start.dist;
      preview(start.x, start.y);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!start || e.touches.length >= 2) return;
      const s0 = start;
      start = null;
      commit(s0.x, s0.y);
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      scale *= Math.exp(-e.deltaY * 0.01);
      preview(x, y);
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => commit(x, y), 200);
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.clearTimeout(wheelTimer);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("wheel", onWheel);
    };
  }, [doc]);

  // Leaving the browser's full screen (Esc, back gesture) also closes ours.
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [full]);

  const toggleFull = () => {
    if (full) {
      setFull(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    } else {
      setFull(true);
      // Real full screen where the browser allows it (not on iPhone); the overlay covers the page either way.
      void outer.current?.requestFullscreen?.().catch(() => undefined);
    }
  };

  // Buttons step to the next preset size, even after a pinch left the zoom in between two.
  const zoomBy = (d: number) => {
    const next = d > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001);
    if (next) setZoom(next);
  };

  const check = () => {
    const el = box.current;
    if (!el || !doc) return;
    // Which page is at the middle of the box.
    const mid = el.scrollTop + el.clientHeight / 2;
    const canvases = el.querySelectorAll<HTMLCanvasElement>("canvas[data-page]");
    for (const c of canvases) {
      if (c.offsetTop <= mid) setPage(Number(c.dataset.page));
    }
    if (!done && el.scrollTop + el.clientHeight >= el.scrollHeight - 16) {
      setDone(true);
      onReachedEnd();
    }
  };

  // A one-page PDF that fits without scrolling counts as read.
  useEffect(() => {
    if (doc && width) requestAnimationFrame(check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, width, zoom]);

  if (failed) return null;

  return (
    <div
      ref={outer}
      className={cn("overflow-hidden border-foreground/20", full ? "fixed inset-0 z-[100] flex flex-col bg-background" : "rounded-lg border-2")}
      data-testid={testId}
    >
      {doc && shareName && <SharePdf doc={doc} name={shareName} />}
      {doc && (
        <div className="flex items-center justify-between gap-2 border-b-2 border-foreground/20 bg-card px-2 py-1.5">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => zoomBy(-1)} disabled={zoom <= MIN_ZOOM} className="grid h-9 w-9 place-items-center rounded-md hover:bg-muted disabled:opacity-40" aria-label="Zoom out" data-testid={testId && `${testId}-zoom-out`}>
              <ZoomOut className="h-5 w-5" />
            </button>
            <button type="button" onClick={() => setZoom(1)} className="min-w-14 rounded-md px-1 py-1 font-mono text-sm font-bold hover:bg-muted" aria-label="Reset zoom" data-testid={testId && `${testId}-zoom`}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" onClick={() => zoomBy(1)} disabled={zoom >= MAX_ZOOM} className="grid h-9 w-9 place-items-center rounded-md hover:bg-muted disabled:opacity-40" aria-label="Zoom in" data-testid={testId && `${testId}-zoom-in`}>
              <ZoomIn className="h-5 w-5" />
            </button>
          </div>
          <button type="button" onClick={toggleFull} className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm font-bold hover:bg-muted" data-testid={testId && `${testId}-fullscreen`}>
            {full ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
            <span>{full ? "Exit full screen" : "Full screen"}</span>
          </button>
        </div>
      )}
      <div ref={box} onScroll={check} className={cn("touch-pan-x touch-pan-y overflow-auto overscroll-contain bg-muted/60 p-3", full ? "min-h-0 flex-1" : "h-[70vh]")}>
        {!doc && (
          <div className="grid h-full place-items-center text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )}
        {doc && width > 0 && (
          <div ref={pages} className="mx-auto flex w-max min-w-full flex-col items-center gap-3">
            {sizes.map((s, i) => (
              <Page key={i} doc={doc} n={i + 1} size={s} width={Math.round(width * zoom)} />
            ))}
          </div>
        )}
      </div>
      {doc && (
        <div className={cn("flex items-center justify-between gap-2 border-t-2 border-foreground/20 px-3 py-2 text-sm font-bold", done ? "bg-secondary" : "bg-accent/30")}>
          <span className="font-mono">
            Page {page} of {doc.numPages}
          </span>
          {done ? (
            <span className="inline-flex items-center gap-1" data-testid={testId && `${testId}-done`}>
              <Check className="h-4 w-4" /> Read to the end
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <ChevronsDown className="h-4 w-4" /> Scroll to the end to acknowledge
            </span>
          )}
        </div>
      )}
    </div>
  );
}
