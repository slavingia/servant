// The Agents widget on the home screen and the Lock Screen: how many agents are working and your newest chats.
// It runs in the widget extension's own runtime ('widget' directive): nothing outside the function exists there,
// so every constant lives inside it and all data comes in as props (lib/agent-glance.ts, widgetProps).
import { HStack, Image, Link, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, frame, lineLimit, padding, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { AgentsWidgetProps } from '../src/lib/agent-glance';

const AgentsWidget = (props: AgentsWidgetProps & { accent?: string }, environment: WidgetEnvironment) => {
  'widget';
  const accent = props.accent || '#0071BC';
  const family = environment.widgetFamily;
  const background = containerBackground({ type: 'hierarchical', style: 'quinary' }, 'widget');
  const plain = containerBackground('clear', 'widget');
  const agentLink = 'servant:///agent';
  const chatLink = (id: string) => `servant:///chat/${encodeURIComponent(id)}`;
  const count = (n: number) => (n === 0 ? 'No' : n < 10 ? ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] : String(n));
  const headline = props.working === 0 ? 'No agents working' : `${count(props.working)} ${props.working === 1 ? 'agent' : 'agents'} working`;
  const rows = props.rows || [];
  const lockScreen = family === 'accessoryInline' || family === 'accessoryRectangular' || family === 'accessoryCircular';
  const title = (row: { title: string }) => (lockScreen && !props.previews ? 'Agent' : row.title);

  if (!props.signedIn) {
    if (family === 'accessoryInline') return <Text modifiers={[widgetURL(agentLink)]}>Servant: sign in</Text>;
    return (
      <VStack alignment="leading" spacing={4} modifiers={[lockScreen ? plain : background, widgetURL(agentLink), frame({ maxWidth: 1000, maxHeight: 1000, alignment: 'topLeading' })]}>
        <Text modifiers={[font({ textStyle: 'headline' })]}>Agent</Text>
        <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle('secondary')]}>Open Servant to sign in</Text>
      </VStack>
    );
  }

  if (family === 'accessoryInline') {
    return <Text modifiers={[widgetURL(agentLink)]}>{headline}</Text>;
  }
  if (family === 'accessoryCircular') {
    return (
      <VStack spacing={0} modifiers={[plain, widgetURL(agentLink)]}>
        <Image systemName={props.working ? 'ellipsis.bubble.fill' : 'bubble.left'} size={16} />
        <Text modifiers={[font({ size: 20, weight: 'semibold' })]}>{String(props.working)}</Text>
      </VStack>
    );
  }
  if (family === 'accessoryRectangular') {
    const first = rows.find(r => r.working) || rows[0];
    return (
      <VStack alignment="leading" spacing={1} modifiers={[plain, widgetURL(first ? chatLink(first.id) : agentLink), frame({ maxWidth: 1000, alignment: 'leading' })]}>
        <Text modifiers={[font({ textStyle: 'headline' }), lineLimit(1)]}>{headline}</Text>
        {first ? <Text modifiers={[font({ textStyle: 'caption' }), lineLimit(1)]}>{title(first)}</Text> : null}
        {first?.line ? <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle('secondary'), lineLimit(1)]}>{first.line}</Text> : null}
      </VStack>
    );
  }

  const row = (r: AgentsWidgetProps['rows'][number]) => (
    <Link key={r.id} destination={chatLink(r.id)}>
      <HStack spacing={8} alignment="center">
        <Image systemName={r.working ? 'circle.dotted' : r.unread ? 'circle.fill' : 'checkmark.circle'} size={12} color={r.working || r.unread ? accent : 'secondary'} />
        <VStack alignment="leading" spacing={0}>
          <Text modifiers={[font({ textStyle: 'subheadline', weight: r.unread ? 'semibold' : 'regular' }), lineLimit(1)]}>{r.title}</Text>
          {r.line ? <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle(r.working ? accent : 'secondary'), lineLimit(1)]}>{r.line}</Text> : null}
        </VStack>
        <Spacer />
      </HStack>
    </Link>
  );

  if (family === 'systemSmall') {
    const first = rows.find(r => r.working) || rows[0];
    return (
      <VStack alignment="leading" spacing={6} modifiers={[background, widgetURL(first?.working ? chatLink(first.id) : agentLink), frame({ maxWidth: 1000, maxHeight: 1000, alignment: 'topLeading' })]}>
        <HStack spacing={6}>
          <Image systemName="sparkles" size={14} color={accent} />
          <Text modifiers={[font({ textStyle: 'caption', weight: 'semibold' }), foregroundStyle(accent)]}>Agent</Text>
        </HStack>
        <Text modifiers={[font({ size: 34, weight: 'bold' })]}>{String(props.working)}</Text>
        <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle('secondary'), lineLimit(1)]}>{props.working === 1 ? 'agent working' : 'agents working'}</Text>
        <Spacer />
        {first ? <Text modifiers={[font({ textStyle: 'caption', weight: 'medium' }), lineLimit(2)]}>{first.working ? first.line : first.title}</Text> : <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle('secondary')]}>No chats yet</Text>}
      </VStack>
    );
  }

  const shown = rows.slice(0, family === 'systemMedium' ? 3 : 6);
  return (
    <VStack alignment="leading" spacing={family === 'systemMedium' ? 6 : 10} modifiers={[background, frame({ maxWidth: 1000, maxHeight: 1000, alignment: 'topLeading' })]}>
      <Link destination={agentLink}>
        <HStack spacing={6}>
          <Image systemName="sparkles" size={14} color={accent} />
          <Text modifiers={[font({ textStyle: 'headline' })]}>{headline}</Text>
          <Spacer />
          {props.unread ? <Text modifiers={[font({ textStyle: 'caption', weight: 'semibold' }), foregroundStyle(accent)]}>{`${props.unread} unread`}</Text> : null}
        </HStack>
      </Link>
      {shown.length ? shown.map(row) : <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle('secondary'), padding({ top: 4 })]}>Start a chat with Agent in Servant</Text>}
      <Spacer />
    </VStack>
  );
};

export default createWidget<AgentsWidgetProps & { accent?: string }>('AgentsWidget', AgentsWidget, { signedIn: false, previews: false, working: 0, unread: 0, rows: [], updatedAt: 0 });
