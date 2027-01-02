import { useState } from "react";
import { Modal, Platform, Share, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { api, ServerError } from "../lib/server";
import { useSession } from "../lib/session";
import { createThemedStyles, radius, space, typography, useTheme } from "../lib/theme";
import { Button } from "./Button";

// "Invite your manager": a name, then a one-use link to send them. Whoever joins with it becomes your manager, who
// decides what your agent may reach (docs/entitlements.md).
export function InviteManager() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { account } = useSession();
  const [inviting, setInviting] = useState(false);
  const [managerName, setManagerName] = useState("");
  const [managerLink, setManagerLink] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  if (!account) return null;
  const closeInvite = () => { setInviting(false); setManagerName(""); setManagerLink(null); setInviteError(null); setLinkCopied(false); };
  const makeManagerInvite = async () => {
    const name = managerName.replace(/\s+/g, " ").trim();
    if (inviteBusy) return;
    if (!name) { setInviteError("Enter your manager's name"); return; }
    setInviteBusy(true); setInviteError(null);
    try {
      const invite = await api.inviteManager(account, name);
      setManagerLink(invite.webLink ?? invite.link);
    } catch (e) {
      setInviteError(e instanceof ServerError ? e.message : "Couldn't make the invite. Try again");
    } finally { setInviteBusy(false); }
  };
  const copyManagerLink = async () => {
    if (!managerLink) return;
    try { if (!(await Clipboard.setStringAsync(managerLink))) throw new Error("Clipboard unavailable"); setLinkCopied(true); }
    catch { setInviteError("Couldn't copy the link. Select it and copy it yourself"); }
  };
  return <>
    <Button testID="invite-manager" label="Invite your manager" kind="link" onPress={() => setInviting(true)} style={styles.open} />
    <Modal visible={inviting} transparent animationType="fade" onRequestClose={closeInvite}>
      <View style={styles.scrim}>
        <View accessibilityViewIsModal style={styles.card}>
          <Text accessibilityRole="header" style={styles.cardTitle}>Invite your manager</Text>
          {managerLink ? <>
            <Text style={styles.inviteNote}>{`Send this link to ${managerName.trim()}. It works once. When they join ${account.serverName}, they become your manager.`}</Text>
            <Text testID="manager-link" selectable style={styles.inviteLink}>{managerLink}</Text>
            {inviteError ? <Text accessibilityRole="alert" style={styles.inviteError}>{inviteError}</Text> : null}
            {Platform.OS !== "web" ? <Button label="Share invite link" onPress={() => Share.share({ message: `Join ${account.serverName} on Servant as my manager: ${managerLink}` }).catch(() => setInviteError("Couldn't open sharing. Copy the link instead"))} /> : null}
            <Button label={linkCopied ? "Copied" : "Copy invite link"} kind="secondary" onPress={() => void copyManagerLink()} />
            <Button label="Done" kind="secondary" onPress={closeInvite} />
          </> : <>
            <Text style={styles.inviteNote}>For when your manager isn't on {account.serverName} yet. They join with a link from you and become the person who decides what your agent may reach.</Text>
            <Text style={styles.inviteLabel}>Their name</Text>
            <TextInput testID="manager-name" accessibilityLabel="Your manager's name" value={managerName} onChangeText={value => { setManagerName(value); setInviteError(null); }} maxLength={80} editable={!inviteBusy}
              autoCapitalize="words" autoFocus onSubmitEditing={() => void makeManagerInvite()} style={styles.inviteInput} placeholderTextColor={colors.muted} />
            {inviteError ? <Text accessibilityRole="alert" style={styles.inviteError}>{inviteError}</Text> : null}
            <Button testID="make-manager-invite" label="Make invite link" busy={inviteBusy} onPress={() => void makeManagerInvite()} />
            <Button label="Cancel" kind="secondary" onPress={closeInvite} />
          </>}
        </View>
      </View>
    </Modal>
  </>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  open: { alignSelf: "flex-start", marginLeft: -space.side },
  scrim: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: space.side, paddingVertical: space.lg, backgroundColor: colors.scrim },
  card: { width: "100%", maxWidth: 420, maxHeight: "100%", backgroundColor: colors.background, borderRadius: radius.lg, padding: space.side, overflow: "hidden", gap: space.sm },
  cardTitle: { ...typography.heading, color: colors.ink },
  inviteNote: { ...typography.body, color: colors.muted },
  inviteLabel: { ...typography.label, color: colors.muted },
  inviteInput: controls.input,
  inviteLink: { ...typography.body, color: colors.ink },
  inviteError: { ...typography.caption, color: colors.red },
}));
