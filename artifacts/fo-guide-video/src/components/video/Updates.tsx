import { Stage, Text, Row, Stroke, Crop, pos, teal, sun } from "./Field";
export function Updates() {
  return (
    <Stage bg={teal} seconds={6.55} cut={3} map>
      <div style={pos(11, 10, 79)}>
        <Text size={14}>Updates</Text>
        <Row delay={0.4}>Read each update.</Row>
        <Row delay={1.2}>Acknowledge it.</Row>
        <Row delay={2}>Pass its short quiz.</Row>
        <Text delay={2.7} space={6} size={7.6} color={sun}>
          Within 72 hours
        </Text>
        <Stroke delay={4.7} duration={1.6} />
        <Text delay={3.7}>
          Miss the deadline and your supervisor is notified.
        </Text>
      </div>
      <Crop
        id={6}
        x={92}
        y={19}
        w={76}
        h={59}
        from={0.12}
        to={0.17}
        angle={3}
        seconds={6}
      />
    </Stage>
  );
}
