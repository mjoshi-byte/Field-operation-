import { motion } from "framer-motion";
import { Stage, Text, Crop, pos, sun, pine } from "./Field";
export function Quizzes() {
  return (
    <Stage bg={sun} seconds={3.85} cut={1}>
      <Crop
        id={7}
        x={10}
        y={23}
        w={75}
        h={48}
        from={0.12}
        to={0.16}
        angle={-3}
        seconds={3.4}
      />
      <div style={pos(96, 17, 75)}>
        <Text size={13}>Quizzes</Text>
        <Text space={5} delay={0.55}>
          Pass each quiz within
        </Text>
        <Text size={18} delay={1.08} space={13}>
          72 hours
        </Text>
      </div>
      <svg style={pos(88, 42, 86, 39)} viewBox="0 0 86 39">
        <motion.path
          d="M64 5 C35 -2 -2 6 3 22 S84 39 83 18 Q82 3 44 3"
          stroke={pine}
          fill="none"
          strokeWidth="1.2"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ delay: 1.3, duration: 2.5 }}
        />
      </svg>
    </Stage>
  );
}
