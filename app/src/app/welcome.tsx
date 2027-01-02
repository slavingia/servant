import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PageTitle } from "../components/Band";
import { Button } from "../components/Button";
import { DesktopSignIn } from "../components/DesktopSignIn";
import { JoinLink } from "../components/JoinLink";
import { ProjectCredit } from "../components/ProjectCredit";
import { getDesktopWorkspace, getWebWorkspace, watchDesktopInvites } from "../lib/desktop";
import { pairHref, parseInvite, parseSignedIn } from "../lib/invite";
import { useSession } from "../lib/session";
import { createThemedStyles, space } from "../lib/theme";

// Signed out: paste the link you were sent. The Mac app, and a browser app built for one server, can also be let in
// from a phone that is signed in, and show that first.
export default function Welcome() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { account } = useSession();
  const params = useLocalSearchParams<{ new?: string; link?: string }>();
  const [picked, setUseLink] = useState<boolean | null>(null);
  const useLink = picked ?? params.new === "1";
  const desktopWorkspace = getDesktopWorkspace();
  const webWorkspace = desktopWorkspace ? null : getWebWorkspace();
  // A saved account from before encryption needs a fresh invite for the same person.
  const reconnect = !!account;

  // On the Mac, an invite link opened from Terminal, Mail or a browser (such as
  // the one `servant invite --owner` prints) signs in with no phone or QR code.
  useEffect(() => watchDesktopInvites(link => {
    const done = parseSignedIn(link);
    if (done) { router.navigate({ pathname: "/pair", params: { done } }); return; }
    const invite = parseInvite(link);
    if (invite) router.push(pairHref(invite));
  }), []);

  if (desktopWorkspace && !useLink) return <DesktopSignIn workspace={desktopWorkspace} onUseLink={() => setUseLink(true)} />;
  if (webWorkspace && !useLink && !reconnect) return <DesktopSignIn workspace={webWorkspace} device="Browser" onUseLink={() => setUseLink(true)} />;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <PageTitle description={reconnect ? "Ask your admin for a new invite for your existing account to enable encryption and keep your chats." : undefined}>{reconnect ? "Reconnect securely" : "Join your team"}</PageTitle>
          <View style={styles.form}>
            <JoinLink link={params.link} focus={params.new === "1"} />
            {desktopWorkspace || webWorkspace ? <Button label="Sign in with your phone" kind="link" onPress={() => setUseLink(false)} style={styles.phone} /> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <ProjectCredit />
    </View>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { paddingTop: space.lg, paddingBottom: space.xxl, width: "100%", maxWidth: 440, alignSelf: "center" },
  form: { marginHorizontal: space.side },
  phone: { marginTop: space.sm },
}));
