import { motion } from "framer-motion";
import { Stage, Text, Stroke, pos, sun, teal, Crop } from "./Field";
export function Welcome() {
  return (
    <Stage bg={teal} seconds={3.8} cut={4} map>
      <motion.div
        style={{ ...pos(92, 7, 85, 85), borderRadius: "50%", background: sun }}
        initial={{ scale: 0.54 }}
        animate={{ scale: [0.54, 0.73, 1, 1.06] }}
        transition={{ duration: 3.8, times: [0, 0.21, 0.45, 1] }}
      />
      <svg style={pos(0, 0, 178, 100)} viewBox="0 0 178 100">
        <motion.path
          d="M-2 98C48 67 85 100 102 53S87 6 152 -3"
          stroke={sun}
          strokeWidth=".36"
          fill="none"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 2.8, delay: 0.3 }}
        />
      </svg>
      <div style={pos(11, 22, 92)}>
        <Text code color={sun}>
          Production Field Officer guide
        </Text>
        <Text size={17.4} space={4}>
          Instawork
        </Text>
        <Text size={20} color={sun} delay={0.4}>
          Learn
        </Text>
        <Stroke delay={1.2} width={51} />
      </div>
      <motion.div
        style={{ ...pos(111, 6, 42, 86) }}
        animate={{ scale: [1, 1.025, 1.24], rotate: [0, -3, -7] }}
        transition={{ duration: 3.8, times: [0, 0.72, 1] }}
      >
        <Crop id={5} x={0} y={0} w={41.8} h={87.6} phone angle={7} />
      </motion.div>
    </Stage>
  );
}
