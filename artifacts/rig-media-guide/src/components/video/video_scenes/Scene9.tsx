import { AnimatePresence, motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { C, EASE, PUSH, RAIL, Rise, SNAP, Shot, Swap, Tile, line, type, useBeats } from '../kit';

const RECAP = ['Fill the details', 'Send 10 in order', 'Fix any rejects'];

export function Scene9() {
  //                     1 no pen 2-4 recap       5 lockup 6 loop
  const beat = useBeats([1150, 1850, 2500, 3100, 4200, 6050]);
  const view = beat >= 5 ? 'end' : beat >= 2 ? 'recap' : 'sent';
  const loop = beat >= 6;
  return (
    <Shot bg={C.lime} from="circle(0% at 90% 85%)" to="circle(150% at 90% 85%)" duration={0.5} exit={{ scale: 1.005, rotate: 0 }}>
      <Swap id={view} style={{ left: '5%', top: view === 'recap' ? '9vmin' : '8vmin', width: '160vmin' }}>
        {view === 'sent' && (
          <>
            <Rise style={type(34, { lineHeight: 0.84 })}>All 10 sent.</Rise>
            <div style={{ height: '3vmin' }} />
            <Rise show={beat >= 1} style={type(22, { color: C.teal })}>No penalty.</Rise>
          </>
        )}
        {view === 'recap' && RECAP.map((t, i) => (
          <motion.div key={t} style={{ display: 'flex', alignItems: 'center', gap: '4vmin', height: '21.5vmin', color: C.ink, transformOrigin: '0 50%' }} initial={{ opacity: 0, scale: 1.3 }} animate={{ opacity: beat >= i + 2 ? 1 : 0, scale: beat >= i + 2 ? 1 : 1.3 }} transition={{ ...SNAP, opacity: { duration: 0.08 } }}>
            <span style={{ width: '15vmin', height: '15vmin', borderRadius: '50%', background: C.ink, color: C.lime, display: 'grid', placeItems: 'center' }}><Check strokeWidth={3.4} style={{ width: '9.5vmin', height: '9.5vmin' }} /></span>
            <span style={type(19)}>{t}</span>
          </motion.div>
        ))}
        {view === 'end' && (
          <>
            <Rise style={type(33, { lineHeight: 0.84, letterSpacing: '-0.035em' })}>All 10</Rise>
            <Rise delay={0.12} style={type(33, { lineHeight: 0.84, letterSpacing: '-0.035em', color: C.teal })}>by 9 AM</Rise>
          </>
        )}
      </Swap>
      <AnimatePresence>
        {view === 'end' && !loop && (
          <motion.div style={{ position: 'absolute', right: '5%', top: '12vmin', textAlign: 'right', color: C.ink }} initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
            <Rise delay={0.35} style={type(9)}>Rig media</Rise>
            <div style={{ height: '1vmin' }} />
            <Rise delay={0.45} style={line(4.6)}>Instawork Learn</Rise>
          </motion.div>
        )}
      </AnimatePresence>
      <div style={{ position: 'absolute', left: '50%', top: '50%' }}>
        {Array.from({ length: 10 }, (_, i) => (
          <motion.div key={i} style={{ position: 'absolute', left: `${RAIL.x(i) - RAIL.size / 2}vmin`, top: `${RAIL.y - RAIL.size / 2}vmin`, zIndex: i === 0 ? 5 : 1 }}
            initial={{ scale: i > 7 ? 0.3 : 1 }}
            animate={loop ? { scale: i === 0 ? 19.3 : 0.6, x: i === 0 ? '72vmin' : '0vmin', y: i === 0 ? '-35vmin' : '20vmin', backgroundColor: i === 0 ? C.lime : 'rgba(0,0,0,0)' } : { scale: 1, y: view === 'end' ? ['0vmin', '-4vmin', '0vmin'] : '0vmin' }}
            transition={loop ? { duration: 0.5, ease: PUSH } : { ...SNAP, delay: i > 7 && view === 'sent' ? 0.05 + (i - 8) * 0.12 : 0, y: { duration: 0.4, delay: i * 0.05, ease: EASE } }}>
            <Tile i={i} size={RAIL.size} bg={loop && i === 0 ? C.lime : C.ink} fg={loop && i === 0 ? C.ink : C.lime} />
          </motion.div>
        ))}
      </div>
    </Shot>
  );
}
