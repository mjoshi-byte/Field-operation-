import { Stage, Text, Crop, Row, pos, pine, sun, Stroke } from "./Field";
export function Rig() {
  return (
    <Stage bg={pine} seconds={5.45}>
      <Crop
        id={9}
        x={12}
        y={6}
        w={66}
        h={87}
        from={0.15}
        to={0.82}
        seconds={5}
        angle={-2}
      />
      <div style={pos(88, 15, 78)}>
        <Text code color={sun}>
          Production only
        </Text>
        <Text size={13} space={3}>
          Rig media
        </Text>
        <Text space={3} delay={0.6}>
          Tap Rig media in the bottom bar.
        </Text>
        <Row delay={1.5}>Select city and shift.</Row>
        <Row delay={2.5}>Enter the IC name and rig IC number.</Row>
        <Stroke width={44} delay={3.55} duration={1.65} />
      </div>
    </Stage>
  );
}
