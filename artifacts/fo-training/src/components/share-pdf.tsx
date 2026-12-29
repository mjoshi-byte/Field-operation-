import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { Share2 } from "lucide-react";
import { Btn } from "./bits";

/** Share the selected version's actual bytes, not an authenticated storage URL. */
export function SharePdf({ doc, name }: { doc: PDFDocumentProxy; name: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [save, setSave] = useState(false);
  const file = useRef<File | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function share() {
    setBusy(true);
    setNote("");
    try {
      if (!file.current) {
        const bytes = await doc.getData();
        if (!mounted.current) return;
        const base = name.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
        file.current = new File([new Uint8Array(bytes)], `${base || "Document"}.pdf`, { type: "application/pdf" });
      }
      const pdf = file.current;
      const data = { files: [pdf] };
      if (!save && navigator.share && navigator.canShare?.(data)) {
        // Loading a large document can outlast the browser's tap permission.
        if (navigator.userActivation?.isActive === false) {
          setNote("PDF ready. Tap Share PDF again to choose an app.");
          return;
        }
        await navigator.share(data);
      } else if (!save) {
        setSave(true);
        setNote("Direct sharing isn’t available here. Save the PDF, then attach it in WhatsApp or email.");
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(pdf);
        link.download = pdf.name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        setNote("Attach the saved PDF in WhatsApp or email.");
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (file.current && !save) {
        setSave(true);
        setNote("Couldn’t open sharing. Save the PDF to attach it manually.");
      } else setNote("Couldn’t prepare the PDF. Please reopen the file and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card p-2">
      <Btn onClick={share} disabled={busy} className="min-h-11" testId="share-library-pdf">
        <Share2 className="h-4 w-4" />{busy ? "Preparing…" : save ? "Save PDF to attach" : "Share PDF"}
      </Btn>
      <span role="status" className="flex-1 basis-48 text-sm text-muted-foreground">
        {note || "Recipients can save and forward this copy without signing in."}
      </span>
    </div>
  );
}
