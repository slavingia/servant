import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { JoinLink } from "../components/JoinLink";
import { useSession } from "../lib/session";
import { createThemedStyles, space, typography } from "../lib/theme";

export default function JoinServer() {
  const { supportsMultipleServers } = useSession();
  const { link } = useLocalSearchParams<{ link?: string }>();
  const styles = useStyles();
  return <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <Text style={styles.description}>{supportsMultipleServers ? "Your other servers stay signed in." : "Update the Servant Mac app to join more than one server. Your current server stays signed in."}</Text>
      {supportsMultipleServers ? <JoinLink link={link} /> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { width: "100%", maxWidth: 440, alignSelf: "center", padding: space.side, paddingBottom: space.xxl },
  description: { ...typography.body, color: colors.muted, marginBottom: space.lg },
}));
