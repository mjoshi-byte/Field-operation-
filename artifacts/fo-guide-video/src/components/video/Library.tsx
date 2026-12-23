import { Stage, Text, Crop, pos, paper, teal, Stroke, pine } from "./Field";
export function Library() {
  return (
    <Stage bg={paper} seconds={5.45} cut={2}>
      <div style={{ ...pos(104, -1, 80, 104), background: teal }} />
      <Crop
        id={8}
        x={93}
        y={8}
        w={72}
        h={82}
        from={0.17}
        to={1.03}
        seconds={5}
      />
      <div style={pos(11, 16, 75)}>
        <Text size={15}>Library</Text>
        <Text space={5} delay={0.5}>
          Read or watch every guide, PDF and video to the end.
        </Text>
        <Text space={8} delay={2.5}>
          Then tap
        </Text>
        <Text size={8} delay={3} color={pine} space={2}>
          “I have read this”
        </Text>
        <Stroke width={58} duration={1.55} delay={3.65} />
      </div>
    </Stage>
  );
}
