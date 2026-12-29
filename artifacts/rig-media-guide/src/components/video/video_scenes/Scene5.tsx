import { motion } from 'framer-motion';
import { C, EASE, PUSH, Rise, Shot, Swap, type, useBeats } from '../kit';
import { Card, ItemRow, Kicker, Tap, UploadPanel, scaleVar, u } from '../RigUI';

export function Scene5() {
  //                    1 tap 2 flip 3 aim  4 tap 5 file 6 aim 7 tap 8 upload 9 sent 10 unlock 11 push
  const beat = useBeats([650, 1300, 2150, 3000, 3600, 4000, 4600, 4950, 7100, 7900, 8450]);
  const sent = beat >= 9;
  const panel = beat >= 2 && !sent;
  const next = beat >= 10;
  const caption = next ? 'The next item opens' : sent ? 'Sent to QA' : beat >= 8 ? 'Keep this page open' : beat >= 5 ? 'Tap Upload for approval' : panel ? 'Record it, or pick from phone' : 'Tap Upload';
  const cam = beat >= 11 ? { scale: 1.24, y: '-1vmin', rotateX: 0 } : beat >= 6 && panel ? { scale: 1.04, y: '-2vmin', rotateX: 0 } : panel ? { scale: 1, y: '0vmin', rotateX: 0 } : { scale: 1.12, y: '0vmin', rotateX: 0 };
  return (
    <Shot bg={C.paper} from="inset(8% 4% 82% 66% round 2vmin)" to="inset(0% 0% 0% 0% round 0vmin)" exit={{ scale: 1.25, rotate: 0 }}>
      {/* Lime floor: rises as the upload runs. */}
      <motion.div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '100%', background: C.lime, transformOrigin: '50% 100%' }} initial={{ scaleY: 0.3 }} animate={{ scaleY: sent ? 1.02 : beat >= 8 ? 0.86 : 0.3 }} transition={{ duration: beat >= 8 && !sent ? 2.1 : 0.4, ease: beat >= 8 && !sent ? 'linear' : EASE }} />
      <motion.div style={{ position: 'absolute', left: '50%', top: '25vmin', transformPerspective: '160vmin', ...scaleVar(0.245) }} initial={{ scale: 1.35, y: '6vmin', rotateX: 12 }} animate={cam} transition={{ duration: 0.75, ease: PUSH }}>
        <motion.div style={{ position: 'absolute', left: u(-220), top: 0, transformPerspective: '160vmin', transformOrigin: '50% 40%' }} initial={{ rotateX: 0, opacity: 1 }} animate={panel ? { rotateX: 90, opacity: 0 } : { rotateX: 0, opacity: 1 }} transition={{ duration: 0.24, ease: EASE, delay: panel ? 0 : 0.03 }}>
          <Card w={440}>
            <Kicker>10 media items · in order</Kicker>
            <ItemRow first n={1} label="Pre-check" state={sent ? 'pending' : 'open'} sub={sent ? 'Sent just now' : 'Video'} />
            <ItemRow n={2} label="Pre-pack" state={next ? 'open' : 'locked'} sub={next ? 'Video' : 'Opens after Pre-check'} />
            <ItemRow n={3} label="Data Collector" photo state="locked" sub="Opens after Pre-pack" />
            <Tap x="88%" y={u(62)} show={beat < 2} pressed={beat === 1} />
            <motion.div style={{ position: 'absolute', left: u(8), right: u(8), top: u(95), height: u(60), borderRadius: u(12), border: `${u(4)} solid ${C.ink}`, boxSizing: 'border-box' }} initial={{ opacity: 0, scale: 1.1 }} animate={{ opacity: next ? 1 : 0, scale: next ? 1 : 1.1 }} transition={{ duration: 0.3, ease: EASE }} />
          </Card>
        </motion.div>
        <motion.div style={{ position: 'absolute', left: u(-220), top: 0, transformPerspective: '160vmin', transformOrigin: '50% 40%' }} initial={{ rotateX: -90, opacity: 0 }} animate={panel ? { rotateX: 0, opacity: 1 } : { rotateX: -90, opacity: 0 }} transition={{ duration: 0.26, ease: EASE, delay: panel ? 0.03 : 0 }}>
          <UploadPanel picked={beat >= 5} uploading={beat >= 8 && !sent} progressSec={2.0}>
            <Tap x={beat >= 6 ? '80%' : beat >= 3 ? '64%' : '37%'} y={u(beat >= 6 ? 256 : 192)} show={beat >= 2 && beat < 8} pressed={beat === 4 || beat === 7} />
          </UploadPanel>
        </motion.div>
      </motion.div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '21vmin' }}>
        <Swap id={caption} style={{ left: '3%', right: '3%', top: '6vmin' }}>
          <div style={{ textAlign: 'center' }}><Rise style={type(13)}>{caption}</Rise></div>
        </Swap>
      </div>
    </Shot>
  );
}
