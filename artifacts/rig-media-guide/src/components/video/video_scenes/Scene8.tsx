import { motion } from 'framer-motion';
import { C, EASE, PUSH, RAIL, Rise, SNAP, Shot, Tile, line, type, useBeats } from '../kit';

export function Scene8() {
  //                     1 text 2 red  3 rail 4 sum  5 push
  const beat = useBeats([700, 2150, 2700, 3100, 4500]);
  const red = beat >= 2;
  return (
    <Shot bg={C.ink} from="circle(18% at 27% 50%)" to="circle(130% at 27% 50%)" exit={{ scale: 1.005, rotate: 0 }}>
      {/* 24-hour dial, 9 AM at the top; the hand makes one full rig day. */}
      <motion.div style={{ position: 'absolute', left: '27%', top: '50%', width: 0, height: 0 }} initial={{ scale: 0.8 }} animate={{ scale: red ? 1.5 : 1 }} transition={{ duration: 0.6, ease: red ? PUSH : EASE }}>
        <svg viewBox="-50 -50 100 100" style={{ position: 'absolute', width: '92vmin', height: '92vmin', left: '-46vmin', top: '-46vmin', overflow: 'visible' }}>
          <circle r="42" fill={C.teal} />
          <motion.circle r="46" fill="none" stroke={C.lime} strokeWidth="5" transform="rotate(-90)" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.85, delay: 0.2, ease: [0.5, 0, 0.4, 1] }} />
          {Array.from({ length: 24 }, (_, i) => <line key={i} y1={i % 6 ? -38.5 : -40} y2={i % 6 ? -36 : -33} stroke={C.paper} strokeWidth={i % 6 ? 0.8 : 1.8} transform={`rotate(${i * 15})`} />)}
          {([['9 AM', 0, -24], ['3 PM', 25, 2.4], ['9 PM', 0, 30], ['3 AM', -25, 2.4]] as const).map(([t, x, y]) => <text key={t} x={x} y={y} textAnchor="middle" fill={C.paper} style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontStretch: '78%', fontSize: t === '9 AM' ? 10 : 6.5 }}>{t}</text>)}
        </svg>
        <motion.div style={{ position: 'absolute', left: '-1vmin', top: '-18vmin', width: '2vmin', height: '18vmin', borderRadius: '1vmin', background: C.lime, transformOrigin: '50% 100%' }} initial={{ rotate: 0 }} animate={{ rotate: 360 }} transition={{ duration: 1.85, delay: 0.2, ease: [0.5, 0, 0.4, 1] }} />
        <div style={{ position: 'absolute', left: '-3vmin', top: '-3vmin', width: '6vmin', height: '6vmin', borderRadius: '50%', background: C.lime }} />
      </motion.div>
      <div style={{ position: 'absolute', left: '57%', top: '19vmin', color: C.paper }}>
        <Rise style={line(6)}>One rig day</Rise>
        <div style={{ height: '3vmin' }} />
        <Rise delay={0.15} style={type(27)}>9 AM to</Rise>
        <Rise show={beat >= 1} style={type(27, { color: C.lime })}>9 AM</Rise>
      </div>
      <motion.div style={{ position: 'absolute', inset: 0, background: C.red, color: C.paper }} initial={{ clipPath: 'circle(0% at 27% 50%)' }} animate={{ clipPath: red ? 'circle(130% at 27% 50%)' : 'circle(0% at 27% 50%)' }} transition={{ duration: 0.4, ease: EASE }}>
        <motion.div style={{ position: 'absolute', inset: 0 }} animate={{ scale: beat >= 5 ? 1.06 : 1 }} transition={{ duration: 0.75, ease: PUSH }}>
          <motion.div style={{ ...type(52, { letterSpacing: '-0.04em' }), position: 'absolute', left: '4%', top: '13vmin', transformOrigin: '0 50%' }} initial={{ scale: 1.6, rotate: -5 }} animate={{ scale: red ? 1 : 1.6, rotate: red ? 0 : -5 }} transition={SNAP}>₹250</motion.div>
          <div style={{ position: 'absolute', left: '60%', top: '19vmin', width: '64vmin' }}>
            <Rise show={red} delay={0.15} style={type(14, { whiteSpace: 'nowrap' })}>for each</Rise>
            <Rise show={red} delay={0.22} style={type(14, { whiteSpace: 'nowrap' })}>missing item</Rise>
            <div style={{ height: '3.5vmin' }} />
            <Rise show={beat >= 4} style={line(6.6, { color: C.lime, fontWeight: 700 })}>2 missing = ₹500</Rise>
          </div>
        </motion.div>
      </motion.div>
      <div style={{ position: 'absolute', left: '50%', top: '50%' }}>
        {Array.from({ length: 10 }, (_, i) => (
          <motion.div key={i} style={{ position: 'absolute', left: `${RAIL.x(i) - RAIL.size / 2}vmin`, top: `${RAIL.y - RAIL.size / 2}vmin` }} initial={{ y: '24vmin' }} animate={{ y: beat >= 3 ? '0vmin' : '24vmin', rotate: beat >= 5 && i > 7 ? [0, -6, 6, -4, 4, 0] : 0 }} transition={{ ...SNAP, delay: beat === 3 ? i * 0.03 : 0, rotate: { duration: 0.6 } }}>
            <Tile i={i} size={RAIL.size} empty={i > 7} stroke={C.paper} />
          </motion.div>
        ))}
      </div>
    </Shot>
  );
}
