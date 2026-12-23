import { Paperclip, Trash2 } from "lucide-react";
import type { UpdateAttachment } from "@workspace/api-client-react";
import { ItemRow } from "@/components/library-browser";

/** Library items attached to an update, opened with the same in-app viewers as the Library. */
export function UpdateAttachments({ attachments, onAcked }: { attachments: UpdateAttachment[]; onAcked?: () => void }) {
  if (!attachments.length) return null;
  return (
    <section className="mb-5" data-testid="update-attachments">
      <h2 className="mb-2 inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.2em]">
        <Paperclip className="h-4 w-4" /> From the Library · {attachments.length}
      </h2>
      <div className="space-y-2">
        {attachments.map((a) =>
          a.item ? (
            <ItemRow key={a.itemId} item={a.item} canManage={false} onAcked={onAcked} />
          ) : (
            <div key={a.itemId} className="flex min-h-14 items-center gap-3 rounded-xl border-2 border-dashed border-foreground/40 px-4 text-muted-foreground" data-testid={`attachment-removed-${a.itemId}`}>
              <Trash2 className="h-5 w-5 shrink-0" />
              <span className="min-w-0 flex-1 truncate"><span className="font-bold line-through">{a.title}</span> · removed from the Library</span>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
