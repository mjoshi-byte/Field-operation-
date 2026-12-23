import { Camera, Video } from "lucide-react";
import { motion } from "framer-motion";
import { Stage, Text, pos, paper, ink, sun, pine, v } from "./Field";
const names = [
  "Pre-check",
  "Pre-pack",
  "Installation",
  "Armband",
  "Rig Preview",
  "Post-check",
  "Post-pack",
  "SD Card Image",
];
export function Upload() {
  return (
    <Stage bg={paper} seconds={9.25} cut={1}>
      <div style={pos(10, 9, 158)}>
        <Text size={11}>Upload all 8 in order</Text>
      </div>
      {names.map((name, i) => {
        const photo = i === 3 || i === 7;
        const Icon = photo ? Camera : Video;
        return (
          <motion.div
            key={name}
            style={{
              ...pos(i < 4 ? 10 : 92, 28 + (i % 4) * 14.5, 75, 13),
              borderTop: `.3vmin solid ${ink}`,
              display: "flex",
              alignItems: "center",
              gap: v(2),
              overflow: "hidden",
            }}
            initial={{ opacity: 0, y: "3vmin" }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 + i * 0.72, duration: 0.45 }}
          >
            {photo && (
              <motion.div
                className="absolute inset-0"
                style={{ background: sun, transformOrigin: "left" }}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 1.4, delay: i === 3 ? 6 : 7.4 }}
              />
            )}
            <div
              className="code relative"
              style={{ color: pine, paddingLeft: v(1) }}
            >
              0{i + 1}
            </div>
            <div
              className="display relative"
              style={{ fontSize: v(5.2), flex: 1 }}
            >
              {name}
            </div>
            <Icon size={v(4.6)} className="relative" />
            <div className="code relative" style={{ paddingRight: v(1.5) }}>
              {photo ? "Photo" : "Video"}
            </div>
          </motion.div>
        );
      })}
    </Stage>
  );
}
