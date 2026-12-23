import { motion } from "framer-motion";
import { Stage, Text, pos, teal, sun, Stroke } from "./Field";
export function Review() {
  return (
    <Stage bg={teal} seconds={4.9} cut={2}>
      <svg style={pos(8, 13, 70, 70)} viewBox="0 0 100 100">
        <motion.circle
          cx="50"
          cy="50"
          r="46"
          fill="none"
          stroke={sun}
          strokeWidth="2"
          initial={{ pathLength: 0.1 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 3.9 }}
        />
        <motion.path
          d="M25 51 L43 68 L76 31"
          fill="none"
          stroke={sun}
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ delay: 0.34, duration: 1.24 }}
        />
      </svg>
      <div style={pos(87, 21, 79)}>
        <Text size={13} color={sun}>
          QA review
        </Text>
        <Text space={6} delay={0.5}>
          QA approves or rejects each item.
        </Text>
        <Text space={4} delay={1.5}>
          If rejected, read the reason and resend the item.
        </Text>
        <Stroke delay={2.5} duration={2.2} width={49} />
      </div>
    </Stage>
  );
}
