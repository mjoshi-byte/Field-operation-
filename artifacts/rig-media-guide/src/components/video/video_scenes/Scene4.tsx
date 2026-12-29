import { AnimatePresence, motion } from 'framer-motion';
import { Camera, Check, Video } from 'lucide-react';
import { C, EASE, ITEMS, PUSH, Rise, SNAP, Shot, line, type, useBeats } from '../kit';

export function Scene4() {
  // Beats 1-9 bring items 2-10, 10 is the count, 11 the push. All sit on drum onsets.
  const beat = useBeats([1100, 1750, 2550, 3250, 3900, 4700, 5400, 6000, 6850, 7800, 8800]);
  const done = beat >= 10;
  const i = Math.min(beat, 9);
  const item = ITEMS[i];
  const photo = item.photo && !done;
  const Icon = item.photo ? Camera : Video;
  const fg = photo ? C.ink : C.paper;
  const words = item.name.split(' ');
  const lines = item.name === 'SD Card Image' ? ['SD Card', 'Image'] : words;
  const size = lines.length > 1 ? 25 : item.name.length > 9 ? 22 : 27;
  return (
    <Shot bg={C.ink} from="polygon(0% 48%, 100% 40%, 100% 52%, 0% 60%)" to="polygon(0% -10%, 100% -18%, 100% 110%, 0% 118%)" exit={{ scale: 1.5, x: '-40vmin', rotate: 0 }}>
      {/* The whole field turns lime for a photo. */}
      <motion.div style={{ position: 'absolute', inset: 0, background: C.lime }} initial={{ clipPath: 'circle(0% at 14% 34%)' }} animate={{ clipPath: photo ? 'circle(130% at 14% 34%)' : 'circle(0% at 14% 34%)' }} transition={{ duration: 0.26, ease: EASE }} />
      <motion.div style={{ position: 'absolute', inset: 0 }} animate={beat >= 11 ? { scale: 1.12, x: '-6vmin' } : { scale: 1, x: '0vmin' }} transition={{ duration: 0.85, ease: PUSH }}>
        <div style={{ position: 'absolute', left: '5%', top: '7vmin', color: fg }}><Rise style={line(5.6)}>Send all 10 in this order</Rise></div>
        <AnimatePresence mode="sync">
          <motion.div key={done ? 'count' : i} style={{ position: 'absolute', left: '5%', top: '23vmin', color: fg, transformOrigin: '0 60%' }} initial={{ scale: 1.35, opacity: 0, rotate: -3 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} exit={{ scale: 0.8, opacity: 0, transition: { duration: 0.09 } }} transition={{ ...SNAP, opacity: { duration: 0.07 } }}>
            {done ? (
              <div style={{ paddingTop: '5vmin' }}>
                <div style={type(29)}>7 videos</div>
                <div style={type(29, { color: C.lime, marginTop: '3vmin' })}>3 photos</div>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '3vmin' }}>
                  <span style={{ width: '15vmin', height: '15vmin', borderRadius: '2.4vmin', display: 'grid', placeItems: 'center', background: photo ? C.ink : C.paper, color: photo ? C.lime : C.ink }}><Icon style={{ width: '9vmin', height: '9vmin' }} strokeWidth={2.2} /></span>
                  <span style={type(11, { fontStretch: '90%', fontWeight: 700 })}>{item.photo ? 'Photo' : 'Video'}</span>
                </div>
                <div style={{ height: '5vmin' }} />
                {lines.map((w) => <div key={w} style={type(size)}>{w}</div>)}
              </>
            )}
          </motion.div>
        </AnimatePresence>
        <div style={{ position: 'absolute', right: '4%', top: '6vmin', width: '54vmin', height: '88vmin', boxSizing: 'border-box', padding: '2.2vmin 2.5vmin', borderRadius: '3vmin', background: C.teal, color: C.paper }}>
          {ITEMS.map((it, n) => {
            const on = done || n <= i;
            const hot = done ? it.photo : n === i;
            const RowIcon = it.photo ? Camera : Video;
            return (
              <div key={it.name} style={{ position: 'relative', height: '8.36vmin', display: 'flex', alignItems: 'center', gap: '2vmin', padding: '0 2vmin', color: hot ? C.ink : C.paper }}>
                <motion.div style={{ position: 'absolute', inset: '0.4vmin 0', borderRadius: '1.6vmin', background: C.lime, transformOrigin: '0 50%' }} initial={{ scaleX: 0 }} animate={{ scaleX: hot ? 1 : 0 }} transition={{ duration: 0.2, ease: EASE }} />
                <span style={{ ...type(5.4), position: 'relative', width: '6vmin' }}>{n + 1}</span>
                <motion.span style={{ ...line(4.7), position: 'relative', flex: 1, whiteSpace: 'nowrap' }} initial={{ opacity: 0 }} animate={{ opacity: on ? 1 : 0.38 }} transition={{ duration: 0.15 }}>{it.name}</motion.span>
                {done || n >= i
                  ? <RowIcon style={{ position: 'relative', width: '5vmin', height: '5vmin', opacity: on ? 1 : 0.38 }} />
                  : <Check style={{ position: 'relative', width: '5vmin', height: '5vmin', color: C.lime }} strokeWidth={3} />}
              </div>
            );
          })}
        </div>
      </motion.div>
    </Shot>
  );
}
