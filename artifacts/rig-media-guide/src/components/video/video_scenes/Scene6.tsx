import { motion } from 'framer-motion';
import { C, EASE, PUSH, Rise, Shot, line, type, useBeats } from '../kit';
import { Card, ItemRow, Tap, scaleVar, u } from '../RigUI';

const REASON = 'Rejected: Video is too dark';

export function Scene6() {
  //                     1 green 2 red 3 full 4 tap  5 back 6 push
  const beat = useBeats([1050, 2650, 4250, 4950, 5350, 6750]);
  const full = beat >= 3;
  const again = beat >= 5;
  return (
    <Shot bg={C.amber} from="inset(26% 14% 44% 14% round 3vmin)" to="inset(0% 0% 0% 0% round 0vmin)" exit={{ scale: 0.8, rotate: -3 }}>
      <div style={{ position: 'absolute', left: '5%', top: '12vmin', color: C.ink }}><Rise style={type(20)}>QA checks every item</Rise></div>
      <motion.div style={{ position: 'absolute', left: '50%', top: '43vmin', ...scaleVar(0.35) }} initial={{ scale: 0.85, y: '0vmin' }} animate={{ scale: 1, y: beat >= 1 ? '14vmin' : '0vmin' }} transition={{ duration: beat >= 1 ? 0.45 : 0.9, ease: EASE }}>
        <div style={{ position: 'absolute', left: u(-230) }}><Card w={460} style={{ padding: `${u(18)} ${u(20)}` }}><ItemRow first n={1} label="Pre-check" state="pending" sub="Sent just now" /></Card></div>
      </motion.div>

      <motion.div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '50%', background: C.green, overflow: 'hidden' }} initial={{ y: '-101%' }} animate={{ y: beat >= 1 ? '0%' : '-101%' }} transition={{ duration: 0.45, ease: EASE }}>
        <div style={{ position: 'absolute', left: '4%', top: '16vmin', color: C.ink }}><Rise show={beat >= 1} delay={0.15} style={type(18)}>Approved</Rise></div>
        <motion.div style={{ position: 'absolute', right: '4%', top: '12.5vmin', ...scaleVar(0.25) }} initial={{ scale: 1.3 }} animate={{ scale: beat >= 1 ? 1 : 1.3 }} transition={{ duration: 0.5, delay: 0.1, ease: EASE }}>
          <Card w={372} style={{ paddingBlock: u(20) }}><ItemRow first n={1} label="Pre-check" state="approved" sub="Saved in Google Drive" /></Card>
        </motion.div>
      </motion.div>

      <motion.div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '100%', background: C.red }} initial={{ y: '101%' }} animate={{ y: full ? '0%' : beat >= 2 ? '50%' : '101%' }} transition={{ duration: 0.5, ease: full ? PUSH : EASE }}>
        <motion.div style={{ position: 'absolute', left: '4%', top: '16vmin', color: C.paper }} animate={{ opacity: full ? 0 : 1 }} transition={{ duration: 0.15 }}><Rise show={beat >= 2} delay={0.15} style={type(18)}>Rejected</Rise></motion.div>
        <div style={{ position: 'absolute', left: '5%', top: '6vmin', color: C.paper }}>
          <Rise show={full} delay={0.12} style={type(19)}>Read the reason.</Rise>
          <div style={{ height: '1.5vmin' }} />
          <Rise show={full} delay={0.28} style={type(19, { color: C.lime })}>Upload again.</Rise>
        </div>
        <motion.div style={{ position: 'absolute', right: '4%', transformOrigin: '100% 0', ...scaleVar(0.25) }} initial={{ top: '12.5vmin', scale: 1.3 }} animate={{ top: full ? '49vmin' : '12.5vmin', scale: beat >= 6 ? 1.57 : full ? 1.5 : beat >= 2 ? 1 : 1.3 }} transition={{ duration: 0.55, ease: PUSH }}>
          <Card w={372} style={{ paddingBlock: u(20) }}>
            <ItemRow first n={1} label="Pre-check" state={again ? 'pending' : 'again'} sub={again ? 'Sent just now' : REASON} />
            <Tap x="84%" y="50%" show={full && !again} pressed={beat === 4} />
          </Card>
        </motion.div>
        <div style={{ position: 'absolute', left: '5%', bottom: '4vmin', color: C.paper }}><Rise show={again} style={line(5)}>Back in line for QA.</Rise></div>
      </motion.div>
    </Shot>
  );
}
