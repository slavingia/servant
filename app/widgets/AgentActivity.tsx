// A reply your agent is working on, on the Lock Screen and in the Dynamic Island: the chat, what it is doing now and
// how long it has worked. The app starts it (lib/glance.ios.ts) and updates it while open; the server pushes the
// same props while the phone is locked (server/live-activities.mjs). Runs in the widget runtime: see AgentsWidget.tsx.
import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle, frame, lineLimit, monospacedDigit, padding } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets';
import type { AgentActivityProps } from '../src/lib/agent-glance';

const AgentActivity = (props: AgentActivityProps & { accent?: string }, environment: LiveActivityEnvironment) => {
  'widget';
  const accent = environment.isLuminanceReduced ? '#FFFFFF' : props.accent || '#0071BC';
  const active = props.state === 'working' || props.state === 'stopping' || props.state === 'queued';
  const symbol = props.state === 'replied' ? 'checkmark.circle.fill' : props.state === 'failed' ? 'exclamationmark.circle.fill'
    : props.state === 'stopped' ? 'stop.circle.fill' : props.state === 'queued' ? 'clock' : 'sparkles';
  const color = props.state === 'failed' ? '#D11242' : active || props.state === 'replied' ? accent : 'secondary';
  const steps = props.steps === 1 ? 'One step' : props.steps > 1 && props.steps < 10 ? `${['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][props.steps]} steps` : props.steps ? `${props.steps} steps` : '';
  const running = props.state === 'working' || props.state === 'stopping';
  const timer = (size: number) => running && props.startedAt
    ? <Text timerInterval={{ lower: new Date(props.startedAt), upper: new Date(props.startedAt + 8 * 3600 * 1000) }} countsDown={false} modifiers={[font({ size, weight: 'semibold' }), monospacedDigit(), foregroundStyle(accent), frame({ maxWidth: 64 })]} />
    : <Text modifiers={[font({ size, weight: 'semibold' }), foregroundStyle(color)]}>{props.state === 'replied' ? 'Done' : props.state === 'queued' ? 'Next' : ''}</Text>;

  return {
    banner: (
      <HStack spacing={12} alignment="center" modifiers={[padding({ all: 16 })]}>
        <Image systemName={symbol} size={24} color={color} />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ textStyle: 'headline' }), lineLimit(1)]}>{props.title}</Text>
          <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle(active ? accent : 'secondary'), lineLimit(1)]}>{props.line}</Text>
          {steps ? <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle('secondary')]}>{steps}</Text> : null}
        </VStack>
        <Spacer />
        {timer(17)}
      </HStack>
    ),
    compactLeading: <Image systemName={symbol} color={color} />,
    compactTrailing: timer(14),
    minimal: <Image systemName={symbol} color={color} />,
    expandedLeading: (
      <VStack modifiers={[padding({ leading: 8, top: 8 })]}>
        <Image systemName={symbol} size={22} color={color} />
      </VStack>
    ),
    expandedCenter: <Text modifiers={[font({ textStyle: 'headline' }), lineLimit(1)]}>{props.title}</Text>,
    expandedTrailing: <VStack modifiers={[padding({ trailing: 8, top: 8 })]}>{timer(15)}</VStack>,
    expandedBottom: (
      <HStack modifiers={[padding({ horizontal: 8, bottom: 8 })]}>
        <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle(active ? accent : 'secondary'), lineLimit(1)]}>{props.line}</Text>
        <Spacer />
        {steps ? <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle('secondary')]}>{steps}</Text> : null}
      </HStack>
    ),
  };
};

export default createLiveActivity('AgentActivity', AgentActivity);
