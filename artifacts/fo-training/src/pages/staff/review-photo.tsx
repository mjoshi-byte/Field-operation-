import * as Dialog from "@radix-ui/react-dialog";
import { Maximize, Minimize, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type PhotoProps = { src: string; label: string };
const control =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2 text-sm font-bold hover:bg-white/15 disabled:opacity-40";

export function ReviewPhoto({ src, label }: PhotoProps) {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        aria-label={`Enlarge ${label}`}
        className="relative block max-w-full cursor-zoom-in overflow-hidden rounded-lg border"
      >
        <img
          src={src}
          alt={label}
          loading="lazy"
          className="max-h-[360px] object-contain"
        />
        <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-lg bg-black/75 px-3 py-2 text-xs font-bold text-white">
          <ZoomIn size={16} /> Zoom
        </span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/75" />
        <PhotoViewer src={src} label={label} />
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PhotoViewer({ src, label }: PhotoProps) {
  const viewer = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === viewer.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  async function toggleFull() {
    if (
      document.fullscreenElement === viewer.current &&
      document.fullscreenElement
    ) {
      await document.exitFullscreen();
    } else if (full) setFull(false);
    else {
      // Use the entire page on mobile browsers that don't support element fullscreen.
      setFull(true);
      try {
        await viewer.current?.requestFullscreen?.();
      } catch {
        /* page-sized fallback */
      }
    }
  }
  function scale(next: number) {
    const area = viewport.current;
    if (!area) return;
    const x = (area.scrollLeft + area.clientWidth / 2) / zoom;
    const y = (area.scrollTop + area.clientHeight / 2) / zoom;
    setZoom(next);
    requestAnimationFrame(() => {
      area.scrollLeft = x * next - area.clientWidth / 2;
      area.scrollTop = y * next - area.clientHeight / 2;
    });
  }
  const fullLabel = full ? "Exit full screen" : "Full screen";
  return (
    <Dialog.Content
      ref={viewer}
      aria-describedby={undefined}
      className={`fixed inset-0 z-[101] m-auto flex flex-col overflow-hidden bg-[#101c1e] text-white ${full ? "h-dvh w-screen" : "h-[88dvh] w-[96vw] max-w-6xl rounded-xl"}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/15 px-3">
        <Dialog.Title className="truncate text-sm font-bold">
          {label}
        </Dialog.Title>
        <Dialog.Close aria-label="Close photo" className={control}>
          <X size={21} />
        </Dialog.Close>
      </div>
      <div
        ref={viewport}
        tabIndex={0}
        aria-label="Photo preview"
        className={`min-h-0 flex-1 overflow-auto overscroll-contain ${zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""}`}
        onPointerDown={(e) => {
          if (e.pointerType === "touch" || zoom === 1 || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX + e.currentTarget.scrollLeft,
            y: e.clientY + e.currentTarget.scrollTop,
          };
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollLeft = drag.current.x - e.clientX;
            e.currentTarget.scrollTop = drag.current.y - e.clientY;
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <img
          src={src}
          alt={label}
          draggable={false}
          className="block max-w-none select-none object-contain"
          style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}
        />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1 border-t border-white/15 p-2">
        <button
          className={control}
          aria-label="Zoom out"
          disabled={zoom === 1}
          onClick={() => scale(zoom - 0.5)}
        >
          <ZoomOut size={20} />
        </button>
        <output className="w-14 text-center text-sm font-bold">
          {zoom * 100}%
        </output>
        <button
          className={control}
          aria-label="Zoom in"
          disabled={zoom === 5}
          onClick={() => scale(zoom + 0.5)}
        >
          <ZoomIn size={20} />
        </button>
        <button className={control} onClick={() => scale(1)}>
          Reset
        </button>
        <button
          className={control}
          aria-label={fullLabel}
          title={fullLabel}
          onClick={toggleFull}
        >
          {full ? <Minimize size={20} /> : <Maximize size={20} />}
          <span className="hidden sm:inline">{fullLabel}</span>
        </button>
      </div>
    </Dialog.Content>
  );
}
