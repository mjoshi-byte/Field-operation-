import { useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, type TargetAndTransition } from 'framer-motion';
import { Camera, Video } from 'lucide-react';
import { useSceneTimer } from '@/lib/video';

export const C = {
  ink: '#0b2326', teal: '#1d5c54', mint: '#d5e8e0', paper: '#f3f7ec',
  lime: '#d6f24b', amber: '#f2b43a', red: '#b93424', green: '#bfe3cf',
};
export const EASE = [0.22, 1, 0.36, 1] as const;
export const PUSH = [0.7, 0, 0.3, 1] as const;
export const SNAP = { type: 'spring', stiffness: 320, damping: 27 } as const;

export const ITEMS = [
  { name: 'Pre-check', photo: false }, { name: 'Pre-pack', photo: false },
  { name: 'Data Collector', photo: true }, { name: 'Environment', photo: false },
  { name: 'Installation', photo: false }, { name: 'Armband', photo: true },
  { name: 'Rig Preview', photo: false }, { name: 'Post-check', photo: false },
  { name: 'Post-pack', photo: false }, { name: 'SD Card Image', photo: true },
];

const font = (family: string, file: string, range: string) =>
  `@font-face{font-family:'${family}';font-weight:100 900;font-stretch:75% 125%;font-display:block;src:url('${import.meta.env.BASE_URL}fonts/${file}.woff2') format('woff2');unicode-range:${range};}`;
const LATIN = 'U+0000-00FF,U+2000-206F,U+2190-2193,U+2212';
const EXT = 'U+0100-02BA,U+20A0-20AB,U+20AD-20C4';
/** Local faces, resolved through BASE_URL so they load in preview and export alike. */
export const FONT_CSS =
  font('Anek Latin', 'anek', LATIN) + font('Anek Latin', 'anek-ext', EXT) +
  font('Hanken Grotesk', 'hanken', LATIN) + font('Hanken Grotesk', 'hanken-ext', EXT);

/** Number of beats (ms, scene-local) that have passed. */
export function useBeats(times: number[]) {
  const [beat, setBeat] = useState(0);
  useSceneTimer(times.map((time, i) => ({ time, callback: () => setBeat(i + 1) })));
  return beat;
}

export const type = (size: number, over: CSSProperties = {}): CSSProperties => ({
  fontFamily: 'var(--font-display)', fontSize: `${size}vmin`, fontWeight: 800,
  fontStretch: '78%', lineHeight: 0.88, letterSpacing: '-0.025em', margin: 0, ...over,
});
export const line = (size = 4.4, over: CSSProperties = {}): CSSProperties =>
  type(size, { fontWeight: 600, fontStretch: '95%', lineHeight: 1.16, letterSpacing: '-0.01em', ...over });

/** Scene root: masked reveal in, camera push out. The outgoing scene drops beneath the incoming one. */
export function Shot({ bg, from, to, duration = 0.55, exit, children }: {
  bg: string; from: string; to: string; duration?: number; exit?: TargetAndTransition; children: ReactNode;
}) {
  return (
    <motion.section
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: bg }}
      initial={{ clipPath: from, zIndex: 2 }}
      animate={{ clipPath: to, zIndex: 2 }}
      exit={{ scale: 1.3, rotate: -1.5, transition: { duration: 0.75, ease: PUSH }, ...exit, zIndex: 1 }}
      transition={{ duration, ease: EASE, zIndex: { duration: 0 } }}
    >
      {children}
    </motion.section>
  );
}

/** Text that unmasks upward from its own baseline. */
export function Rise({ show = true, delay = 0, style, children }: { show?: boolean; delay?: number; style?: CSSProperties; children: ReactNode }) {
  return (
    <div style={{ overflow: 'hidden', ...style, padding: '0.14em 0.06em 0.18em', margin: '-0.14em -0.06em -0.18em' }}>
      <motion.div
        initial={{ y: '125%', rotate: 3 }}
        animate={show ? { y: '0%', rotate: 0 } : { y: '125%', rotate: 3 }}
        transition={{ duration: 0.5, delay: show ? delay : 0, ease: EASE }}
        style={{ transformOrigin: '0% 100%' }}
      >
        {children}
      </motion.div>
    </div>
  );
}

/** Replaces one text block with another in a fixed place, overlapping the two. */
export function Swap({ id, style, children }: { id: string | number; style?: CSSProperties; children: ReactNode }) {
  return (
    <div style={{ position: 'absolute', ...style }}>
      <AnimatePresence mode="sync">
        <motion.div
          key={id}
          style={{ position: 'absolute', left: 0, right: 0, top: 0 }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.08, delay: 0.06 } }}
          exit={{ opacity: 0, y: '-4vmin', transition: { duration: 0.14 } }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** One of the ten items as a numbered tile. Size is in vmin; everything scales from it. */
export function Tile({ i, size, empty = false, fg = C.ink, bg = C.lime, stroke = C.ink }: { i: number; size: number; empty?: boolean; fg?: string; bg?: string; stroke?: string }) {
  const Icon = ITEMS[i].photo ? Camera : Video;
  return (
    <div style={{ width: `${size}vmin`, height: `${size}vmin`, borderRadius: `${size * 0.16}vmin`, position: 'relative', boxSizing: 'border-box', background: empty ? 'transparent' : bg, color: empty ? stroke : fg, border: empty ? `${size * 0.04}vmin dashed ${stroke}` : 'none' }}>
      <div style={{ ...type(size * 0.6), position: 'absolute', left: `${size * 0.11}vmin`, bottom: `${size * 0.02}vmin` }}>{i + 1}</div>
      <Icon strokeWidth={2.4} style={{ position: 'absolute', right: `${size * 0.1}vmin`, top: `${size * 0.1}vmin`, width: `${size * 0.27}vmin`, height: `${size * 0.27}vmin` }} />
    </div>
  );
}

/** Shared rail position (vmin from centre) so the tiles match across shots 1, 8 and 9. */
export const RAIL = { size: 14, y: 35, x: (i: number) => (i - 4.5) * 16 };
