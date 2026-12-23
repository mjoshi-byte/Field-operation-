import { Stage, Text, Row, pos, paper, pine, Crop, Stroke } from "./Field";
export function Access() {
  return (
    <Stage bg={paper} seconds={6.55}>
      <Crop
        id={1}
        x={94}
        y={6}
        w={73}
        h={87}
        from={0.968}
        to={0.878}
        seconds={5.9}
        angle={2}
      />
      <div style={pos(11, 11, 78)}>
        <Text size={15}>Sign in</Text>
        <Row delay={0.5} color={pine}>
          Email and password
        </Row>
        <Row delay={1.3} color={pine}>
          6-digit code by email
        </Row>
        <Row delay={2.1} color={pine}>
          Continue with Google
        </Row>
        <Text size={6.2} delay={3.1} space={8} color={pine}>
          Choose your language
        </Text>
        <Text delay={3.6} space={2}>
          English, Hindi, Kannada,
          <br />
          Telugu or Marathi
        </Text>
        <Stroke delay={4.6} duration={1.6} width={38} />
      </div>
    </Stage>
  );
}
