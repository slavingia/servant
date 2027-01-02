import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { ApproveFromPhone } from "./ApproveFromPhone";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "./Button";
import type { DesktopWorkspace } from "../lib/desktop";
import { pairHref } from "../lib/invite";
import { previewInvite } from "../lib/server";
import { useSession } from "../lib/session";
import { LANDING } from "../lib/landing";
import { createThemedStyles, space, typography } from "../lib/theme";
import { ProjectCredit } from "./ProjectCredit";

// The Mac app's first screen: already use Servant on your phone? Approve this
// Mac there. Otherwise paste a sign-in link or the team's invite.
export function DesktopSignIn({ workspace, onUseLink, device = "Mac" }: { workspace: DesktopWorkspace; onUseLink: () => void; device?: "Mac" | "Browser" }) {
  const styles = useStyles();
  const { setAccount } = useSession();
  const insets = useSafeAreaInsets();
  // A server people sign in to with Login.gov says so, and that comes first.
  const { server, serverKey, discovery } = workspace;
  const [provider, setProvider] = useState("");
  useEffect(() => {
    let current = true;
    previewInvite({ code: "", server, serverKey, discovery }).then(said => { if (current) setProvider(said.signInWith ?? ""); }, () => {});
    return () => { current = false; };
  }, [server, serverKey, discovery]);
  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text accessibilityRole="header" style={styles.title}>{device === "Mac" ? "Sign in on your Mac" : "Sign in to Servant"}</Text>
        {provider ? <Button testID="sign-in-with" label={`Sign in with ${provider}`} onPress={() => router.push(pairHref({ code: "", server, serverKey, discovery }))} style={styles.provider} /> : null}
        <ApproveFromPhone side key={`${workspace.server}:${workspace.serverKey}:${workspace.discovery}`} workspace={workspace} device={device}
          onSignedIn={account => { setAccount(account); router.replace(LANDING); }} />
        <Button label="Use a link instead" kind="secondary" onPress={onUseLink} style={styles.alt} />
      </ScrollView>
      <ProjectCredit />
    </View>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { width: "100%", maxWidth: 820, alignSelf: "center", paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xxl, alignItems: "center" },
  title: { ...typography.display, color: colors.ink, textAlign: "center" },
  provider: { alignSelf: "center", width: "100%", maxWidth: 420, marginTop: space.lg, marginBottom: space.sm },
  alt: { alignSelf: "center", width: "100%", maxWidth: 420, marginTop: space.sm },
}));
