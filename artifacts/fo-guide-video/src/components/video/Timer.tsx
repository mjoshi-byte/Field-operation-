import { motion } from "framer-motion";
import { Stage, Text, Crop, pos, paper, ink } from "./Field";
export function Timer() {
  return (
    <Stage bg={paper} seconds={3.8} cut={1}>
      <div style={{ ...pos(9, 9, 160), textAlign: "center" }}>
        <Text size={11}>Check the timer</Text>
        <Text delay={0.6} color="#ad391f" space={2}>
          Red means overdue.
        </Text>
      </div>
      <Crop id={5} x={32} y={33} w={114} h={34} from={1.13} />
      <svg style={pos(53, 36.6, 54, 17)} viewBox="0 0 54 17">
        <motion.path
          d="M27 2 C60 2 60 15 27 15 S-6 2 27 2"
          fill="none"
          stroke={ink}
          strokeWidth=".75"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.9, delay: 1.1 }}
        />
      </svg>
      <div style={{ ...pos(9, 75, 160), textAlign: "center" }}>
        <Text size={6.6} delay={1.8}>
          Finish overdue tasks first.
        </Text>
      </div>
    </Stage>
  );
}
