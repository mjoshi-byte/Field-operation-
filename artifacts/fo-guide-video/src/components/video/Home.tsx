import { Stage, Text, Stroke, Crop, pos, sun, pine } from "./Field";
export function Home() {
  return (
    <Stage bg={sun} seconds={3.85} cut={2}>
      <Crop
        id={5}
        x={10}
        y={18}
        w={79}
        h={61}
        from={1.015}
        to={1.04}
        angle={-3}
        seconds={3.5}
      />
      <div style={pos(98, 17, 71)}>
        <Text size={12}>
          Start on
          <br />
          Home
        </Text>
        <Text delay={0.55} space={5}>
          Check your To do list for updates and quizzes.
        </Text>
        <Text delay={1.5} space={4}>
          Open an item to begin.
        </Text>
        <Stroke width={47} color={pine} delay={1.9} duration={1.7} />
      </div>
    </Stage>
  );
}
