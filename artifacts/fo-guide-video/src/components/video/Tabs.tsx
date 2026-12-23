import { useState } from "react";
import { motion } from "framer-motion";
import { useSceneTimer } from "@/lib/video";
import { Stage, Text, pos, teal, sun, screens, v, ink } from "./Field";
const tabs = [
  ["Home", "Check your tasks"],
  ["Updates", "Read new instructions"],
  ["Quizzes", "Test your knowledge"],
  ["Rig media", "Upload photos and videos"],
  ["Library", "Find guides and files"],
];
export function Tabs() {
  const [i, set] = useState(0);
  useSceneTimer(
    [1, 2, 3, 4].map((k) => ({ time: k * 1300, callback: () => set(k) })),
  );
  return (
    <Stage bg={teal} seconds={6.55} cut={1}>
      <div style={{ ...pos(9, 13, 160), textAlign: "center" }}>
        <Text size={10.8}>Your Production tabs</Text>
      </div>
      <div
        style={{
          ...pos(14, 34, 150, 27),
          overflow: "hidden",
          borderRadius: v(3),
          boxShadow: `0 1.5vmin ${ink},0 0 0 .55vmin ${ink}`,
        }}
      >
        {[5, 6, 7, 9, 8].map((id, j) => (
          <img
            key={j}
            src={screens[id]}
            alt=""
            style={{
              position: "absolute",
              bottom: 0,
              opacity: i === j ? 1 : 0,
            }}
          />
        ))}
      </div>
      <motion.div
        style={{ ...pos(20, 64, 18, 1), borderRadius: v(2), background: sun }}
        animate={{ x: v(i * 30) }}
        transition={{ duration: 0.42, ease: "easeOut" }}
      />
      <motion.div
        key={i}
        className="display"
        style={{ ...pos(9, 73, 160), fontSize: v(6.4), textAlign: "center" }}
        initial={{ y: v(2), opacity: 0.5 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.37 }}
      >
        <span style={{ color: sun }}>{tabs[i][0]} · </span>
        {tabs[i][1]}
      </motion.div>
    </Stage>
  );
}
