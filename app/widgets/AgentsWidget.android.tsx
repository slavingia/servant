// The Agents widget on an Android home screen: how many agents are working and your newest chats. Same props
// and name as the iPhone widget (AgentsWidget.tsx), built from the Jetpack Compose subset Android widgets support.
// It runs in the widget's own runtime ('widget' directive), so every constant lives inside the function. Taps
// send a target ("open:<path>") that plugins/with-widget-open-app.js turns into opening servant:///<path>.
import { Box, Button, Column, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import { background, cornerRadius, fillMaxSize, fillMaxWidth, height, paddingAll, size } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { ReactNode } from 'react';
import type { AgentsWidgetProps } from '../src/lib/agent-glance';

const AgentsWidget = (props: AgentsWidgetProps & { accent?: string }, environment: WidgetEnvironment) => {
  'widget';
  const dark = environment.colorScheme === 'dark';
  const accent = props.accent || '#0071BC';
  const surface = dark ? '#1C1C1E' : '#FFFFFF';
  const ink = dark ? '#FFFFFF' : '#1B1B1B';
  const muted = dark ? '#AEAEB2' : '#5C5C5C';
  const clear = '#00000000';
  const count = (n: number) => (n === 0 ? 'No' : n < 10 ? ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] : String(n));
  const headline = props.working === 0 ? 'No agents working' : `${count(props.working)} ${props.working === 1 ? 'agent' : 'agents'} working`;
  const rows = (props.rows || []).slice(0, 4);
  // Android widgets have no links: a button's target reaches the app, which opens the path.
  const tap = (path: string, child: ReactNode) => (
    <Button {...({ target: `open:${path}` } as object)} colors={{ containerColor: clear, contentColor: ink }} contentPadding={{ start: 0, top: 0, end: 0, bottom: 0 }} modifiers={[fillMaxWidth()]}>
      {child}
    </Button>
  );
  const dot = (color: string) => <Box modifiers={[size(8, 8), cornerRadius(4), background(color)]} />;

  if (!props.signedIn) {
    return tap('agent', (
      <Column modifiers={[fillMaxSize(), background(surface), cornerRadius(20), paddingAll(16)]}>
        <Text color={ink} style={{ fontSize: 16, fontWeight: "bold" }}>Agent</Text>
        <Text color={muted} style={{ fontSize: 13 }}>Open Servant to sign in</Text>
      </Column>
    ));
  }

  return (
    <Column modifiers={[fillMaxSize(), background(surface), cornerRadius(20), paddingAll(16)]}>
      {tap('agent', (
        <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
          <Text color={ink} style={{ fontSize: 16, fontWeight: "bold" }} maxLines={1}>{headline}</Text>
          <Spacer modifiers={[fillMaxWidth()]} />
          {props.unread ? <Text color={accent} style={{ fontSize: 13, fontWeight: "bold" }}>{`${props.unread} unread`}</Text> : null}
        </Row>
      ))}
      <Spacer modifiers={[height(8)]} />
      {rows.length ? rows.map(r => (
        <Column key={r.id} modifiers={[fillMaxWidth()]}>
          {tap(`chat/${encodeURIComponent(r.id)}`, (
            <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
              {dot(r.working || r.unread ? accent : muted)}
              <Spacer modifiers={[size(10, 1)]} />
              <Column modifiers={[fillMaxWidth()]}>
                <Text color={ink} style={{ fontSize: 14, fontWeight: r.unread ? 'bold' : 'normal' }} maxLines={1}>{r.title}</Text>
                {r.line ? <Text color={r.working ? accent : muted} style={{ fontSize: 12 }} maxLines={1}>{r.line}</Text> : null}
              </Column>
            </Row>
          ))}
          <Spacer modifiers={[height(6)]} />
        </Column>
      )) : <Text color={muted} style={{ fontSize: 14 }}>Start a chat with Agent in Servant</Text>}
    </Column>
  );
};

export default createWidget<AgentsWidgetProps & { accent?: string }>('AgentsWidget', AgentsWidget, { signedIn: false, previews: false, working: 0, unread: 0, rows: [], updatedAt: 0 });
