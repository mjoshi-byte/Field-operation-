import { motion } from 'framer-motion';
import { C, EASE, PUSH, Rise, Shot, Swap, line, type, useBeats } from '../kit';
import { Card, Field, RIG, Tap, scaleVar, u } from '../RigUI';

const COPY = [
  { big: ['City'], small: 'Pick your city.' },
  { big: ['Shift'], small: 'Day or night. This only picks the Google Drive folder.' },
  { big: ['IC', 'name'], small: 'Spell it the same way every time.' },
  { big: ['IC', 'number'], small: 'Type 121 or IC-121. Both work.' },
  { big: ['Rig', 'ready'], small: 'Now the 10 items open, one by one.' },
];
//             0 tap  1 Pune 2 Shift 3 Day  4 name  5-9 Mohit                    10 no.  11-13 digits      14 fold 15 push
const BEATS = [1000, 1550, 2700, 3900, 5250, 5700, 5850, 6000, 6150, 6300, 7000, 7400, 7620, 7840, 8850, 9900];

export function Scene3() {
  const beat = useBeats(BEATS);
  const ready = beat >= 15;
  const field = ready ? 4 : beat >= 11 ? 3 : beat >= 5 ? 2 : beat >= 3 ? 1 : 0;
  const name = 'Mohit'.slice(0, Math.max(0, Math.min(5, beat - 5)));
  const num = '121'.slice(0, Math.max(0, Math.min(3, beat - 11)));
  const pushed = beat >= 16;
  return (
    <Shot bg={C.mint} from="inset(38% 20% 20% 48% round 4vmin)" to="inset(0% 0% 0% 0% round 0vmin)" exit={{ scale: 1.35, rotate: 1.5 }}>
      <motion.div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '62%', background: C.teal, transformOrigin: '0 50%' }} initial={{ scaleX: 1.4 }} animate={{ scaleX: ready ? 1.7 : 1 }} transition={{ duration: ready ? 0.3 : 0.7, ease: ready ? EASE : PUSH }} />
      <div style={{ position: 'absolute', left: '4%', top: '50%', ...scaleVar(0.275) }}>
        <motion.div style={{ transformOrigin: '0 0' }} initial={{ y: '-20vmin', scale: 1.25 }} animate={{ y: `${-24 - field * 28.6}vmin`, scale: 1, opacity: ready ? 0 : 1 }} transition={{ duration: 0.65, ease: PUSH, opacity: { duration: 0.2 } }}>
          <Card>
            <div style={{ fontSize: u(21), fontWeight: 900, height: u(40) }}>New rig</div>
            <Field label="City" value={beat >= 2 ? 'Pune' : ''} placeholder="Select your city" select active={field === 0} />
            <Field label="Shift" value={beat >= 4 ? 'Day / Morning shift' : 'Select shift'} placeholder="" select active={field === 1} help="All items are due by 9 AM either way." />
            <Field label="IC name" value={name} placeholder="e.g. Mohit" active={field === 2} help="Type the IC's name the same way every time." />
            <Field label="Rig IC number" value={num} placeholder="e.g. 121" active={field === 3} help={`You can type 121 or IC-121.${beat >= 14 ? ' Using IC-121.' : ''}`} />
            <Tap x="78%" y={u(field === 0 ? 103 : 207)} show={(beat >= 1 && beat < 3) || beat === 3 || beat === 4} pressed={beat === 2 || beat === 4} />
          </Card>
        </motion.div>
        <motion.div style={{ position: 'absolute', left: 0, top: '-19vmin', ...scaleVar(0.32) }} initial={{ rotateX: -80, opacity: 0, scale: 0.8, transformPerspective: 900 }} animate={ready ? { rotateX: 0, opacity: 1, scale: pushed ? 1.12 : 1 } : { rotateX: -80, opacity: 0, scale: 0.8 }} transition={{ duration: pushed ? 0.7 : 0.45, ease: pushed ? PUSH : EASE }}>
          <Card w={320} style={{ padding: `${u(24)} ${u(22)}` }}>
            <div style={{ fontSize: u(34), fontWeight: 900, lineHeight: 1.15 }}>IC-121 · Mohit</div>
            <div style={{ fontSize: u(17), fontWeight: 600, color: RIG.muted, marginTop: u(5) }}>Pune · Day shift</div>
          </Card>
        </motion.div>
      </div>
      <Swap id={field} style={{ left: '65.5%', top: '22vmin', width: '55vmin' }}>
        <div style={{ color: ready ? C.lime : C.ink }}>
          {COPY[field].big.map((w, i) => <Rise key={w} delay={i * 0.09} style={type(COPY[field].big.length > 1 ? 19 : 29)}>{w}</Rise>)}
          <div style={{ height: '4.5vmin' }} />
          <Rise delay={0.25} style={line(5, { color: ready ? C.paper : C.ink })}>{COPY[field].small}</Rise>
        </div>
      </Swap>
    </Shot>
  );
}
