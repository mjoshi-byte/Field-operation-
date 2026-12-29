// The app's Rig media screen, redrawn from fo-training/src/pages/fo/rig-media.tsx for camera moves.
// Every size is in app pixels multiplied by --p, so a parent decides how large the screen appears.
import type { CSSProperties, ReactNode } from 'react';
import { motion } from 'framer-motion';
import { BookOpen, Camera, Check, ChevronDown, ChevronRight, Clock, FileQuestion, Home, Image as ImageIcon, Inbox, Lock, Play, Plus, Upload, X } from 'lucide-react';
import { C, EASE } from './kit';

export const u = (n: number) => `calc(var(--p) * ${n})`;
export const scaleVar = (vmin: number) => ({ '--p': `${vmin}vmin` }) as CSSProperties;
export const RIG = { ink: '#0f2a2e', teal: '#1d5c54', soft: '#eef6f3', line: '#dfe7e4', field: '#cfdcd8', muted: '#5b6f6c' };
const ic = (n: number): CSSProperties => ({ width: u(n), height: u(n), flexShrink: 0 });
const row: CSSProperties = { display: 'flex', alignItems: 'center' };
const txt = (size: number, weight = 700, over: CSSProperties = {}): CSSProperties => ({ fontSize: u(size), fontWeight: weight, lineHeight: 1.35, ...over });

export function Card({ w = 360, style, children }: { w?: number; style?: CSSProperties; children: ReactNode }) {
  return (
    <div style={{ width: u(w), boxSizing: 'border-box', padding: u(16), borderRadius: u(16), background: '#fdfefd', border: `1px solid ${RIG.line}`, color: RIG.ink, fontFamily: 'var(--font-app)', position: 'relative', boxShadow: '0 2vmin 5vmin rgba(11,35,38,.18)', ...style }}>
      {children}
    </div>
  );
}
export const Kicker = ({ children, color = RIG.teal }: { children: ReactNode; color?: string }) => (
  <div style={txt(11, 800, { letterSpacing: '.16em', textTransform: 'uppercase', color })}>{children}</div>
);

/** Fingertip. Position it inside the element it presses so the camera carries both. */
export function Tap({ x, y, show, pressed }: { x: string; y: string; show: boolean; pressed: boolean }) {
  return (
    <motion.div
      style={{ position: 'absolute', width: u(44), height: u(44), marginLeft: u(-22), marginTop: u(-22), zIndex: 9 }}
      initial={{ left: x, top: y, opacity: 0, scale: 1.5 }}
      animate={{ left: x, top: y, opacity: show ? 1 : 0, scale: pressed ? 0.78 : 1 }}
      transition={{ duration: 0.4, ease: EASE, scale: { duration: 0.16 }, opacity: { duration: 0.2 } }}
    >
      <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'rgba(11,35,38,.42)', border: `${u(3)} solid ${C.lime}`, boxSizing: 'border-box' }} />
      <motion.div
        style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: `${u(3)} solid ${C.ink}`, boxSizing: 'border-box' }}
        initial={{ scale: 1, opacity: 0 }}
        animate={pressed ? { scale: [1, 2.6], opacity: [0.9, 0] } : { scale: 1, opacity: 0 }}
        transition={{ duration: 0.5, ease: 'easeOut' }}
      />
    </motion.div>
  );
}

export const TABS = [{ label: 'Home', icon: Home }, { label: 'Updates', icon: Inbox }, { label: 'Quizzes', icon: FileQuestion }, { label: 'Rig media', icon: Camera }, { label: 'Library', icon: BookOpen }];
export function NavBar({ active }: { active: number }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', background: 'hsl(224 63% 43%)', borderTop: `${u(2)} solid hsl(229 31% 16%)`, height: u(78), color: '#fdfdff', fontFamily: 'var(--font-app)' }}>
      {TABS.map((t, i) => (
        <div key={t.label} style={{ ...row, flexDirection: 'column', justifyContent: 'center', gap: u(3) }}>
          <span style={{ ...row, justifyContent: 'center', width: u(48), height: u(36), borderRadius: u(18), background: active === i ? 'hsl(223 100% 96%)' : 'transparent', color: active === i ? 'hsl(224 63% 35%)' : 'inherit' }}><t.icon style={ic(24)} /></span>
          <span style={txt(12, active === i ? 700 : 500, { whiteSpace: 'nowrap', lineHeight: 1.2 })}>{t.label}</span>
        </div>
      ))}
    </div>
  );
}

export function RigDayBanner() {
  return (
    <div style={{ borderRadius: u(16), padding: u(16), background: RIG.teal, color: '#fbfefc' }}>
      <Kicker color="rgba(251,254,252,.78)">Today's rig day</Kicker>
      <div style={txt(18, 900, { lineHeight: 1.3 })}>Wed, 23 Dec, 9:00 am → Thu, 24 Dec, 9:00 am</div>
      <div style={{ ...row, ...txt(14), gap: u(6), marginTop: u(6), alignItems: 'flex-start' }}><Clock style={{ ...ic(16), marginTop: u(2) }} /><span>21 h 15 m left to send all 10 · ₹250 per missing item</span></div>
    </div>
  );
}

export function Field({ label, value, placeholder, select, help, active }: { label: string; value: string; placeholder: string; select?: boolean; help?: string; active?: boolean }) {
  return (
    <div style={{ position: 'relative', height: u(104), boxSizing: 'border-box' }}>
      <div style={txt(14, 700, { marginBottom: u(4) })}>{label}</div>
      <div style={{ ...row, justifyContent: 'space-between', height: u(48), boxSizing: 'border-box', padding: `0 ${u(12)}`, borderRadius: u(8), border: `${u(1)} solid ${RIG.field}`, background: '#fefffe', ...txt(16, value ? 600 : 400), color: value ? RIG.ink : '#8a9a97' }}>
        <span>{value || placeholder}{active && !select && <span style={{ display: 'inline-block', width: u(2), height: u(19), marginLeft: u(2), background: RIG.teal, verticalAlign: 'middle' }} />}</span>
        {select && <ChevronDown style={ic(18)} />}
      </div>
      {help && <div style={txt(12, 500, { color: RIG.muted, marginTop: u(4), whiteSpace: 'nowrap' })}>{help}</div>}
      <motion.div
        style={{ position: 'absolute', left: u(-6), right: u(-6), top: u(17), height: u(60), borderRadius: u(13), border: `${u(5)} solid ${C.lime}`, boxShadow: `0 0 0 ${u(1.5)} ${C.ink}`, boxSizing: 'border-box' }}
        initial={{ opacity: 0, scale: 1.08 }}
        animate={{ opacity: active ? 1 : 0, scale: active ? 1 : 1.08 }}
        transition={{ duration: 0.28, ease: EASE }}
      />
    </div>
  );
}

export type ItemState = 'open' | 'again' | 'locked' | 'pending' | 'approved';
export function ItemRow({ n, label, photo, state, sub, first }: { n: number; label: string; photo?: boolean; state: ItemState; sub: string; first?: boolean }) {
  const Icon = photo ? ImageIcon : Play;
  const upload = state === 'open' || state === 'again';
  return (
    <div style={{ ...row, gap: u(12), height: u(62), borderTop: first ? 'none' : `1px solid ${RIG.line}` }}>
      <span style={{ ...row, justifyContent: 'center', width: u(40), height: u(40), borderRadius: u(8), background: RIG.soft, color: RIG.teal, flexShrink: 0 }}><Icon style={ic(18)} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={txt(15)}>{n}. {label}</div>
        <div style={txt(12.5, state === 'again' ? 700 : 500, { color: state === 'again' ? '#a12a1c' : RIG.muted, whiteSpace: 'nowrap' })}>{sub}</div>
      </div>
      {upload && <Btn><Upload style={ic(14)} />{state === 'again' ? 'Upload again' : 'Upload'}</Btn>}
      {state === 'locked' && <Lock style={{ ...ic(18), color: '#c98a2b' }} />}
      {state === 'pending' && <Pill bg="#fff4d6" fg="#8a5a00">Waiting for review</Pill>}
      {state === 'approved' && <Pill bg="#dff3ea" fg="#1d5c54"><Check style={ic(13)} />Approved</Pill>}
    </div>
  );
}
export const Btn = ({ children, big, ghost }: { children: ReactNode; big?: boolean; ghost?: boolean }) => (
  <span style={{ ...row, gap: u(5), flexShrink: 0, padding: big ? `${u(11)} ${u(16)}` : `${u(8)} ${u(11)}`, borderRadius: u(8), ...txt(big ? 14 : 12.5), whiteSpace: 'nowrap', color: ghost ? RIG.ink : '#fbfefc', background: ghost ? '#fefffe' : RIG.teal, border: `${u(1)} solid ${ghost ? RIG.field : RIG.teal}` }}>{children}</span>
);
export const Pill = ({ bg, fg, children }: { bg: string; fg: string; children: ReactNode }) => (
  <span style={{ ...row, gap: u(3), flexShrink: 0, padding: `${u(4)} ${u(8)}`, borderRadius: u(99), background: bg, color: fg, ...txt(12), whiteSpace: 'nowrap' }}>{children}</span>
);

export function UploadPanel({ picked, uploading, progressSec, children }: { picked: boolean; uploading: boolean; progressSec: number; children?: ReactNode }) {
  return (
    <Card w={440} style={{ border: `${u(2)} solid #9cc9bb` }}>
      <div style={{ ...row, justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <Kicker>New submission</Kicker>
          <div style={txt(19, 900)}>Upload Pre-check</div>
          <div style={txt(12, 500, { color: RIG.muted })}>IC-121 · Pune · Mohit · Day shift · Video</div>
        </div>
        <span style={{ ...row, justifyContent: 'center', width: u(38), height: u(38), borderRadius: u(8), background: '#eef1f0' }}><X style={ic(16)} /></span>
      </div>
      <div style={{ ...row, flexDirection: 'column', justifyContent: 'center', gap: u(3), height: u(136), marginTop: u(10), borderRadius: u(12), background: '#f8fbfa', border: `${u(2)} dashed #9cc9bb`, boxSizing: 'border-box' }}>
        <div style={txt(16)}>{picked ? 'pre-check.mp4' : 'Choose a video file'}</div>
        <div style={txt(12, 500, { color: RIG.muted })}>{picked ? '84.6 MB' : 'MP4, MOV and more · up to 1 GB'}</div>
        <div style={{ ...row, gap: u(8), marginTop: u(8) }}>
          <Btn ghost><Camera style={ic(16)} />Record</Btn><Btn ghost><Upload style={ic(16)} />From phone</Btn>
        </div>
      </div>
      <div style={{ ...row, justifyContent: 'space-between', gap: u(16), height: u(44), marginTop: u(12) }}>
        <div style={{ flex: 1, opacity: uploading ? 1 : 0 }}>
          <div style={{ height: u(8), borderRadius: u(8), overflow: 'hidden', background: '#e2e9e6' }}>
            <motion.div style={{ height: '100%', background: RIG.teal, transformOrigin: '0 50%' }} initial={{ scaleX: 0 }} animate={{ scaleX: uploading ? 1 : 0 }} transition={{ duration: progressSec, ease: [0.4, 0.1, 0.5, 1] }} />
          </div>
          <div style={txt(12, 700, { color: RIG.muted, marginTop: u(3), whiteSpace: 'nowrap' })}>Uploading… Keep this page open.</div>
        </div>
        <div style={{ opacity: picked ? 1 : 0.5 }}><Btn big>{uploading ? 'Uploading…' : 'Upload for approval'}</Btn></div>
      </div>
      {children}
    </Card>
  );
}

export function RigCard({ id, name, approved, waiting, rejected }: { id: string; name: string; approved: number; waiting: number; rejected: number }) {
  const todo = 10 - approved - waiting - rejected;
  const seg = (n: number, bg: string) => <div style={{ width: `${n * 10}%`, background: bg }} />;
  return (
    <Card style={{ padding: u(14) }}>
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <div>
          <div style={txt(17, 900)}>{id} · {name}</div>
          <div style={txt(12.5, 500, { color: RIG.muted })}>Pune · Day shift · {approved + waiting} of 10 sent</div>
        </div>
        <ChevronRight style={ic(20)} />
      </div>
      <div style={{ display: 'flex', height: u(9), marginTop: u(8), borderRadius: u(9), overflow: 'hidden', background: '#e6ebe9' }}>{seg(approved, '#1d7a4f')}{seg(waiting, '#e0a526')}{seg(rejected, '#c0392b')}</div>
      <div style={{ ...row, gap: u(5), marginTop: u(9) }}>
        {approved > 0 && <Pill bg="#dff3ea" fg="#1d5c54">{approved} approved</Pill>}
        {waiting > 0 && <Pill bg="#fff4d6" fg="#8a5a00">{waiting} waiting</Pill>}
        {rejected > 0 && <Pill bg="#fde4e1" fg="#a12a1c">{rejected} rejected · upload again</Pill>}
        {todo > 0 && <Pill bg="#f1f3f2" fg="#5b6f6c">{todo} not sent</Pill>}
      </div>
    </Card>
  );
}
export const RigsHeader = ({ children }: { children?: ReactNode }) => (
  <Card style={{ padding: `${u(10)} ${u(14)}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
    <div><Kicker>My rigs today</Kicker><div style={txt(17, 900, { whiteSpace: 'nowrap' })}>3 rigs · tap one to open</div></div>
    <div style={{ position: 'relative' }}><Btn><Plus style={ic(15)} />New rig</Btn>{children}</div>
  </Card>
);
