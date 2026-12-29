import { useState } from 'react';
import { Link2, Share2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { inputCls } from '@/components/bits';

export type ReaderKind = 'updates' | 'library' | 'quizzes' | 'supervisor-quizzes';
const liveOrigin = 'https://field-training-hub-1.replit.app';
export function readerPath(kind: ReaderKind, id: number) {
  return kind === 'supervisor-quizzes' ? `/staff/supervisor/quizzes/${id}` : `/fo/${kind}/${id}`;
}
export function readerUrl(kind: ReaderKind, id: number, origin: string, base: string) {
  return new URL(`${base.replace(/\/$/, '')}${readerPath(kind, id)}`, origin).href;
}

export async function sendLink(url: string, share: boolean, device: Navigator) {
  try {
    if (share && typeof device.share === 'function') {
      await device.share({ url });
      return 'shared';
    }
    await device.clipboard.writeText(url);
    return 'copied';
  } catch (error) {
    if (share && (error as Error)?.name === 'AbortError') return 'cancelled';
    return 'manual';
  }
}

export function ShareLink({ kind, id }: { kind: ReaderKind; id: number }) {
  const { toast } = useToast();
  const [failure, setFailure] = useState('');
  const url = readerUrl(kind, id, liveOrigin, import.meta.env.BASE_URL);
  const send = async (share: boolean) => {
    const result = await sendLink(url, share, navigator);
    if (result === 'copied') toast({ title: 'Link copied', description: 'Only people with access can open it.' });
    if (result === 'manual') setFailure(share ? 'Could not share the link' : 'Could not copy the link');
  };
  const cls = 'inline-flex min-h-11 items-center gap-1.5 text-sm font-bold underline';
  return <div className="flex flex-wrap gap-x-4">
    <button type="button" className={cls} onClick={() => send(false)} data-testid={`copy-${kind}-${id}`}><Link2 size={16} />Copy link</button>
    <button type="button" className={cls} onClick={() => send(true)} data-testid={`share-${kind}-${id}`}><Share2 size={16} />Share link</button>
    <Dialog open={!!failure} onOpenChange={open => !open && setFailure('')}>
      <DialogContent className="w-[92vw] max-w-md">
        <DialogHeader><DialogTitle>{failure}</DialogTitle><DialogDescription>Select the link and choose Copy. Only people with access can open it.</DialogDescription></DialogHeader>
        <input readOnly aria-label="Link to copy" value={url} className={inputCls} onFocus={e => e.currentTarget.select()} onClick={e => e.currentTarget.select()} />
      </DialogContent>
    </Dialog>
  </div>;
}
