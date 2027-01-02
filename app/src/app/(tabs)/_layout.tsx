import { Slot, Stack } from "expo-router";
import { WideBack } from "../../components/WideBack";
import { useWideLayout } from "../../lib/layout";
import { useTheme } from "../../lib/theme";

// The app's main pages. Beside the sidebar each takes the pane. On a phone they are pages over the first one, which
// lists your projects and chats: each has Back, and its own title below it.
export default function MainLayout() {
  const wide = useWideLayout();
  const { colors } = useTheme();
  if (wide) return <Slot />;
  return <Stack screenOptions={{ title: "", headerBackVisible: false, headerLeft: () => <WideBack />, headerShadowVisible: false, headerStyle: { backgroundColor: colors.background }, contentStyle: { backgroundColor: colors.background } }}>
    <Stack.Screen name="agent" options={{ headerShown: false }} />
  </Stack>;
}
