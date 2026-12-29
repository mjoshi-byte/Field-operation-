import { AnimatePresence, motion } from 'framer-motion';
import { C, EASE, PUSH, Rise, Shot, Swap, line, type, useBeats } from '../kit';
import { Btn, Card, Field, Kicker, NavBar, RIG, RigDayBanner, Tap, scaleVar, u } from '../RigUI';

const POSES = [
  { x: '32vmin', y: '-86vmin', scale: 1.25, rotate: -3 },
  { x: '30vmin', y: '48vmin', scale: 0.98, rotate: 1.5 },
  { x: '26vmin', y: '-20vmin', scale: 1.22, rotate: 0 },
];

export function Scene2() {
  const beat = useBeats([450, 1650, 2150, 3450]);
  const page = beat >= 3;
  return (
    <Shot bg={C.lime} from="circle(0% at 50% 50%)" to="circle(120% at 50% 50%)" duration={0.4} exit={{ scale: 1.5, rotate: 0 }}>
      <div style={{ position: 'absolute', left: '50%', top: '50%', ...scaleVar(0.25) }}>
        <motion.div initial={{ ...POSES[0], y: '-70vmin', scale: 1.45 }} animate={POSES[beat >= 4 ? 2 : page ? 1 : 0]} transition={{ duration: beat >= 4 ? 0.95 : 0.7, ease: page ? PUSH : EASE }}>
          <div style={{ position: 'absolute', left: u(-180), top: u(-380), width: u(360), height: u(760), borderRadius: u(40), overflow: 'hidden', background: 'hsl(220 33% 97%)', border: `${u(8)} solid ${C.ink}`, color: RIG.ink, fontFamily: 'var(--font-app)' }}>
            <div style={{ height: u(62), padding: `0 ${u(18)}`, display: 'flex', alignItems: 'center', fontSize: u(18), fontWeight: 800, borderBottom: `${u(2)} solid hsl(229 31% 16%)` }}>Instawork Learn</div>
            <AnimatePresence mode="sync">
              {page ? (
                <motion.div key="rig" style={{ position: 'absolute', left: u(14), right: u(14), top: u(80), display: 'grid', gap: u(12), ...{ zIndex: 2 } }} initial={{ opacity: 0, y: '6vmin' }} animate={{ opacity: 1, y: '0vmin' }} transition={{ duration: 0.35, ease: EASE }}>
                  <div>
                    <Kicker>Production FO</Kicker>
                    <div style={{ fontSize: u(30), fontWeight: 900, lineHeight: 1.2 }}>Submit rig media</div>
                    <div style={{ fontSize: u(14), lineHeight: 1.4, color: RIG.muted }}>Upload the 10 items for each rig in order.</div>
                  </div>
                  <RigDayBanner />
                  <Card w={316} style={{ boxShadow: 'none' }}>
                    <div style={{ fontSize: u(20), fontWeight: 900, marginBottom: u(8) }}>New rig</div>
                    <Field label="City" value="" placeholder="Select your city" select />
                    <Field label="Shift" value="Day / Morning shift" placeholder="" select />
                  </Card>
                </motion.div>
              ) : (
                <motion.div key="home" style={{ position: 'absolute', left: u(14), right: u(14), bottom: u(94), display: 'grid', gap: u(12) }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                  <div style={{ fontSize: u(26), fontWeight: 900 }}>To do</div>
                  {['Updates', 'Quizzes'].map((t) => <div key={t} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: u(76), padding: `0 ${u(16)}`, borderRadius: u(14), background: '#fdfefe', border: `${u(2)} solid hsl(222 12% 82%)`, fontSize: u(17), fontWeight: 700 }}>{t}<Btn ghost>Open</Btn></div>)}
                </motion.div>
              )}
            </AnimatePresence>
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 3 }}>
              <NavBar active={beat >= 2 ? 3 : 0} />
              <Tap x={beat >= 1 ? '70%' : '16%'} y={u(28)} show={beat < 3} pressed={beat === 2} />
            </div>
          </div>
        </motion.div>
      </div>
      <Swap id={page ? 'page' : 'tap'} style={{ left: '5%', top: page ? '14vmin' : '13vmin', width: '54vmin' }}>
        {page ? (
          <>
            {['Your', 'page', 'opens'].map((w, i) => <Rise key={w} delay={i * 0.08} style={type(20)}>{w}</Rise>)}
            <div style={{ height: '5vmin' }} />
            <Rise delay={0.3} style={line(4.8)}>Only Production Field Officers see this tab.</Rise>
          </>
        ) : (
          <>
            <Rise style={type(28)}>Tap</Rise>
            <Rise delay={0.12} style={type(28)}>Rig</Rise>
            <Rise delay={0.24} style={type(28)}>media</Rise>
          </>
        )}
      </Swap>
    </Shot>
  );
}
