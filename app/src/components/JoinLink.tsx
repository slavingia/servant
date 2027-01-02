import { useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { accountId } from "../lib/accounts-store";
import { INVITE_EXAMPLE, pairHref, parseInvite } from "../lib/invite";
import { useSession } from "../lib/session";
import { createThemedStyles, space, typography, useTheme } from "../lib/theme";
import { Button } from "./Button";

// The one box for a link, whichever it is: an invite from a teammate, or a sign-in link made on a device that is
// already signed in. The server knows which, so nobody has to choose (pair.tsx asks it).
export function JoinLink({ link = "", focus = false }: { link?: string; focus?: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { account: current, accounts, switchAccount } = useSession();
  const [text, setText] = useState(() => (parseInvite(link) ? link : ""));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const invite = parseInvite(text);
    if (!invite) { setError("That isn't a Servant link. Copy the whole link and paste it here."); return; }
    setError(null);
    // A link to a server this device is already signed in to opens it.
    const here = accounts.find(account => invite.serverKey && account.serverKey === invite.serverKey);
    if (!here) { router.push(pairHref(invite)); return; }
    if (current && accountId(current) === accountId(here)) { router.dismissTo("/"); return; }
    setBusy(true);
    try { await switchAccount(accountId(here)); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't open this server. Try again."); }
    finally { setBusy(false); }
  };
  return <View>
    <Text style={styles.label} nativeID="inviteLabel">Invite or sign-in link</Text>
    {/* What one looks like, so the link can be told from the message around it. */}
    <Text nativeID="inviteExample" style={styles.hint}>Example: {INVITE_EXAMPLE}</Text>
    <TextInput testID="join-link" accessibilityLabelledBy="inviteLabel" accessibilityLabel="Invite or sign-in link" aria-describedby="inviteExample" accessibilityHint={`Example: ${INVITE_EXAMPLE}`}
      value={text} onChangeText={value => { setText(value); setError(null); }} placeholder="Paste your link" placeholderTextColor={colors.muted}
      autoCapitalize="none" autoCorrect={false} autoFocus={focus && Platform.OS !== "web"} multiline style={[styles.input, error && styles.inputError]} />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <Button label="Continue" onPress={() => void go()} busy={busy} disabled={!text.trim()} style={styles.action} />
    {Platform.OS !== "web" ? <Button label="Scan a code" kind="secondary" onPress={() => router.push("/scan")} style={styles.scan} /> : null}
    <Text style={styles.other}>Already use Servant on another device? There, open Settings, then Link a computer, then Make a link. Paste that link here.</Text>
  </View>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  label: { ...typography.label, color: colors.ink },
  hint: { ...typography.caption, color: colors.muted, marginTop: space.xxs },
  input: { ...controls.input, ...controls.inputMultiline, minHeight: 88, marginTop: space.xs },
  inputError: { borderColor: colors.red },
  error: { ...typography.caption, color: colors.red, marginTop: space.xs },
  action: { marginTop: space.md },
  scan: { marginTop: space.sm },
  other: { ...typography.caption, color: colors.muted, marginTop: space.lg },
}));
