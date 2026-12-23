import { motion } from "framer-motion";
import type { CSSProperties, ReactNode } from "react";
import login from "@assets/fo-video/01-sign-in.png";
import production from "@assets/fo-video/05-home-production.png";
import updates from "@assets/fo-video/06-updates.png";
import quizzes from "@assets/fo-video/07-quizzes.png";
import library from "@assets/fo-video/08-library.png";
import rig from "@assets/fo-video/09-rig-media.png";
export const screens = [
  "",
  login,
  "",
  "",
  "",
  production,
  updates,
  quizzes,
  library,
  rig,
];
screens.filter(Boolean).forEach((src) => {
  new Image().src = src;
});
export const ink = "#0e2a2e",
  paper = "#f3eddf",
  sun = "#ffbf1c",
  pine = "#1d714f",
  teal = "#114850";
const ease = [0.18, 0.82, 0.23, 1] as const;
export const v = (n: number) => n + "vmin";
export function pos(
  x: number,
  y: number,
  w: number,
  h?: number,
): CSSProperties {
  return {
    position: "absolute",
    left: v(x),
    top: v(y),
    width: v(w),
    height: h ? v(h) : undefined,
  };
}
type Kids = { children: ReactNode };
export function Stage({
  children,
  bg,
  seconds,
  cut = 0,
  map = false,
}: Kids & { bg: string; seconds: number; cut?: number; map?: boolean }) {
  const light = bg === paper || bg === sun;
  return (
    <motion.div
      className="absolute inset-0 overflow-hidden film"
      style={{ background: bg, color: light ? ink : paper }}
      initial={{
        clipPath: [
          "inset(0% 0% 0% 98%)",
          "circle(2% at 50% 48%)",
          "inset(98% 0% 0% 0%)",
          "inset(0% 98% 0% 0%)",
          "inset(0% 0% 0% 0%)",
        ][cut],
      }}
      animate={{
        clipPath: cut === 1 ? "circle(85% at 50% 48%)" : "inset(0% 0% 0% 0%)",
      }}
      transition={{ duration: 0.46, ease }}
      exit={{
        scale: 1.24,
        rotate: cut % 2 ? 4 : -4,
        transition: { duration: 0.52 },
      }}
    >
      <motion.div
        className="absolute inset-0"
        animate={{ scale: [1.035, 1, 1.012, 1.055] }}
        transition={{
          duration: seconds,
          times: [0, 0.15, 0.81, 1],
          ease: "easeInOut",
        }}
      >
        {map && (
          <motion.svg
            style={pos(-27, -45, 240, 197)}
            viewBox="0 0 240 197"
            animate={{ rotate: 11, scale: 1.13 }}
            transition={{ duration: seconds, ease: "linear" }}
          >
            {Array.from({ length: 24 }, (_, i) => (
              <path
                key={i}
                transform={`translate(139 98) scale(${0.12 + i * 0.105})`}
                fill="none"
                stroke="currentColor"
                opacity=".15"
                strokeWidth=".1"
                d="M-60 -15 C-68 -56 -8 -30 14 -52 S43 -32 56 -12 Q80 28 36 35 T-11 48 Q-51 70 -60 -15Z"
              />
            ))}
          </motion.svg>
        )}
        {children}
      </motion.div>
    </motion.div>
  );
}
export function Text({
  children,
  size,
  delay = 0,
  color,
  code = false,
  space = 0,
}: Kids & {
  size?: number;
  delay?: number;
  color?: string;
  code?: boolean;
  space?: number;
}) {
  return (
    <motion.div
      className={code ? "code" : size ? "display" : ""}
      style={{
        fontSize: size ? v(size) : undefined,
        color,
        marginTop: v(space),
      }}
      initial={{
        opacity: delay ? 0 : 1,
        y: delay ? "3vmin" : "0vmin",
        scale: 0.96,
      }}
      animate={{ opacity: 1, y: "0vmin", scale: 1 }}
      transition={{ duration: 0.48, delay, ease }}
    >
      {children}
    </motion.div>
  );
}
export function Stroke({ delay = 0, color = sun, width = 55, duration = 1 }) {
  return (
    <svg
      style={{ width: v(width), height: v(5), overflow: "visible" }}
      viewBox="0 0 100 8"
      preserveAspectRatio="none"
    >
      <motion.path
        d="M1 6 Q41 -1 99 3"
        stroke={color}
        strokeWidth="3.6"
        fill="none"
        strokeLinecap="round"
        initial={{ pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ delay, duration, ease: "easeOut" }}
      />
    </svg>
  );
}
export function Row({
  children,
  delay,
  color = sun,
}: Kids & { delay: number; color?: string }) {
  return (
    <motion.div
      style={{
        display: "flex",
        gap: v(2.3),
        alignItems: "center",
        marginTop: v(3),
      }}
      initial={{ opacity: 0, x: "-3vmin" }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay, duration: 0.38 }}
    >
      <svg style={{ width: v(5.1), flexShrink: 0 }} viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="15" fill={color} />
        <motion.path
          d="M8 16L14 22L24 10"
          stroke={color === sun ? ink : paper}
          strokeWidth="3.7"
          fill="none"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.4, delay: delay + 0.2 }}
        />
      </svg>
      {children}
    </motion.div>
  );
}
// Top and travel are offsets in screen-width units, preserving source geometry.
export function Crop({
  id,
  x,
  y,
  w,
  h,
  from = 0,
  to = from,
  delay = 0,
  seconds = 4,
  angle = 0,
  phone = false,
}: {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  from?: number;
  to?: number;
  delay?: number;
  seconds?: number;
  angle?: number;
  phone?: boolean;
}) {
  return (
    <motion.div
      style={{
        ...pos(x, y, w, h),
        overflow: "hidden",
        background: paper,
        border: `${v(phone ? 1.15 : 0.46)} solid ${ink}`,
        borderRadius: v(phone ? 4 : 2.7),
        boxShadow: `${v(1.15)} ${v(1.35)} 0 ${ink}, 0 2vmin 5vmin #06242830`,
      }}
      initial={{
        scale: delay ? 0.83 : 1.1,
        opacity: delay ? 0 : 1,
        rotate: angle + 5,
      }}
      animate={{ scale: 1, opacity: 1, rotate: angle }}
      transition={{ delay, duration: 0.84, ease }}
    >
      <motion.img
        alt=""
        src={screens[id]}
        initial={{ y: v(-from * (w - (phone ? 2.3 : 0.92))) }}
        animate={{ y: v(-to * (w - (phone ? 2.3 : 0.92))) }}
        transition={{
          duration: seconds,
          delay: delay + 0.22,
          ease: "easeInOut",
        }}
      />
    </motion.div>
  );
}
