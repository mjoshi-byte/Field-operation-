import { motion } from 'framer-motion';
import { C, EASE, PUSH, RAIL, Rise, SNAP, Shot, Tile, line, type, useBeats } from '../kit';

const SIZE = 30;
const GRID = (i: number) => ({ x: ((i % 5) - 2) * 33, y: (i < 5 ? -1 : 1) * 16.5 });
// Camera poses: inside tile 1, then further back each time a pair lands.
const POSES = [
  { x: 198, y: 49.5, scale: 3 }, { x: 99, y: 33, scale: 2 }, { x: 40, y: 22, scale: 1.45 },
  { x: 16, y: 7, scale: 1.15 }, { x: 0, y: 0, scale: 1 },
];

export function Scene1() {
  const beat = useBeats([500, 800, 1100, 1500, 2150, 2650, 3100, 4250]);
  const rail = beat >= 5;
  const flood = beat >= 8;
  return (
    <Shot bg={C.ink} from="inset(0% 0% 0% 0%)" to="inset(0% 0% 0% 0%)" exit={{ scale: 1.03, rotate: 0 }}>
      <motion.div style={{ position: 'absolute', left: '50%', top: '50%' }} initial={{ x: '594vmin', y: '148vmin', scale: 9 }} animate={rail ? { x: '0vmin', y: '0vmin', scale: 1 } : { x: `${POSES[beat].x}vmin`, y: `${POSES[beat].y}vmin`, scale: POSES[beat].scale }} transition={beat === 0 ? { duration: 0.42, ease: EASE } : SNAP}>
        {Array.from({ length: 10 }, (_, i) => {
          const g = GRID(i);
          const on = i < (beat + 1) * 2;
          const hero = flood && i === 5;
          const target = hero ? { x: '0vmin', y: '0vmin', scale: 9, opacity: 1 }
            : rail ? { x: `${RAIL.x(i)}vmin`, y: `${RAIL.y}vmin`, scale: RAIL.size / SIZE, opacity: 1 }
            : { x: `${g.x}vmin`, y: `${g.y}vmin`, scale: on ? 1 : 0.2, opacity: on ? 1 : 0 };
          return (
            <motion.div key={i} style={{ position: 'absolute', left: `${-SIZE / 2}vmin`, top: `${-SIZE / 2}vmin`, zIndex: hero ? 5 : 1 }}
              initial={{ x: `${g.x}vmin`, y: `${g.y}vmin`, scale: i === 0 ? 1 : 0.2, opacity: i === 0 ? 1 : 0 }} animate={target}
              transition={hero ? { duration: 0.55, ease: PUSH } : { ...SNAP, delay: rail && !flood ? i * 0.025 : 0, opacity: { duration: 0.05 } }}>
              <Tile i={i} size={SIZE} />
            </motion.div>
          );
        })}
      </motion.div>
      <motion.div style={{ position: 'absolute', left: '6%', top: '9vmin', color: C.paper }} animate={flood ? { scale: 1.12, x: '-3vmin' } : { scale: 1, x: '0vmin' }} transition={{ duration: 0.55, ease: PUSH }}>
        <Rise show={beat >= 5} style={type(10.5)}>How to use</Rise>
        <div style={{ height: '4vmin' }} />
        <Rise show={beat >= 6} style={type(42, { color: C.lime, letterSpacing: '-0.035em', lineHeight: 0.84 })}>Rig media</Rise>
        <div style={{ height: '5vmin' }} />
        <Rise show={beat >= 7} style={line(5.4)}>For Production Field Officers</Rise>
      </motion.div>
    </Shot>
  );
}
