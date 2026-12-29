import { motion } from 'framer-motion';
import { C, EASE, PUSH, Rise, Shot, Swap, line, type, useBeats } from '../kit';
import { RigsHeader, RigCard, Tap, scaleVar, u } from '../RigUI';

const RIGS = [
  { id: 'IC-121', name: 'Mohit', approved: 8, waiting: 2, rejected: 0 },
  { id: 'IC-87', name: 'Akshay', approved: 6, waiting: 0, rejected: 1 },
  { id: 'IC-204', name: 'Sahil', approved: 0, waiting: 3, rejected: 0 },
];
const COPY = [
  { big: ['More', 'than one', 'rig?'], small: 'Each IC needs all 10 items.' },
  { big: ['Tap one', 'to open'], small: "See what is rejected or not sent." },
  { big: ['Tap', 'New rig', 'to add'], small: 'Then fill in its details.' },
];

export function Scene7() {
  //                    1 focus 2 tap 3 new 4 tap 5 push
  const beat = useBeats([2150, 3200, 4000, 4950, 5450]);
  const step = beat >= 3 ? 2 : beat >= 1 ? 1 : 0;
  const cam = beat >= 5 ? { x: '-14vmin', y: '26vmin', scale: 1.42, rotateY: 0 }
    : step === 2 ? { x: '-3vmin', y: '14vmin', scale: 1.16, rotateY: -4 }
    : step === 1 ? { x: '-2vmin', y: '-3vmin', scale: 1.14, rotateY: -3 }
    : { x: '0vmin', y: '0vmin', scale: 1, rotateY: -13 };
  return (
    <Shot bg={C.teal} from="circle(14% at 70% 66%)" to="circle(130% at 70% 66%)" exit={{ scale: 0.7, rotate: 6 }}>
      <motion.div style={{ position: 'absolute', right: '5%', top: 0, bottom: 0, width: u(360), ...scaleVar(0.226), transformPerspective: '220vmin' }} initial={{ x: '6vmin', y: '4vmin', scale: 0.92, rotateY: -22 }} animate={cam} transition={{ duration: 0.75, ease: PUSH }}>
        <motion.div style={{ position: 'absolute', left: 0, top: '4vmin' }} initial={{ opacity: 0, scale: 1.4 }} animate={{ opacity: step === 1 ? 0.4 : 1, scale: 1 }} transition={{ duration: 0.45, delay: beat === 0 ? 0.25 : 0, ease: EASE }}>
          <RigsHeader>
            <motion.div style={{ position: 'absolute', inset: u(-5), borderRadius: u(12), border: `${u(4)} solid ${C.lime}`, boxShadow: `0 0 0 ${u(1.5)} ${C.ink}` }} initial={{ opacity: 0 }} animate={{ opacity: step === 2 ? 1 : 0 }} transition={{ duration: 0.2 }} />
            <Tap x="60%" y="70%" show={beat === 3 || beat === 4} pressed={beat === 4} />
          </RigsHeader>
        </motion.div>
        {RIGS.map((r, i) => (
          <motion.div key={r.id} style={{ position: 'absolute', left: 0, top: `${20.5 + i * 26.2}vmin` }} initial={{ scale: i === 0 ? 1.12 : 1.9, opacity: i === 0 ? 1 : 0, y: '4vmin' }} animate={{ scale: 1, opacity: (step === 1 && i !== 1) || step === 2 ? 0.4 : 1, y: '0vmin', x: step === 1 && i === 1 ? '-3vmin' : '0vmin' }} transition={{ duration: 0.5, delay: beat === 0 ? i * 0.5 : 0, ease: EASE }}>
            <RigCard {...r} />
            {i === 1 && <Tap x="90%" y={u(38)} show={beat === 1 || beat === 2} pressed={beat === 2} />}
          </motion.div>
        ))}
      </motion.div>
      <Swap id={step} style={{ left: '4%', top: '15vmin', width: '64vmin' }}>
        <div style={{ color: C.paper }}>
          {COPY[step].big.map((w, i) => <Rise key={w} delay={i * 0.07} style={type(22, { color: w === 'New rig' ? C.lime : C.paper })}>{w}</Rise>)}
          <div style={{ height: '4vmin' }} />
          <Rise delay={0.3} style={line(4.6)}>{COPY[step].small}</Rise>
        </div>
      </Swap>
    </Shot>
  );
}
