import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { BallRefreshControl } from "../../components/BallRefreshControl";
import * as Clipboard from "expo-clipboard";
import { Redirect, router, useFocusEffect, useScrollToTop } from "expo-router";
import { SkeletonRows } from "../../components/Skeleton";
import { Avatar } from "../../components/Messaging";
import { Button, IconButton } from "../../components/Button";
import { AppIcon } from "../../components/AppIcon";
import { PresenceDot, useStatusNow } from "../../components/Presence";
import { api, ServerError, type Person } from "../../lib/server";
import { useLivePresence } from "../../lib/live";
import { sortPeople, PEOPLE_SORTS, type PeopleSort } from "../../lib/people-sort";
import { orgLine, orgRows } from "../../lib/org-chart";
import { presenceDot, presenceLabel } from "../../lib/message-status";
import { useSession } from "../../lib/session";
import { landingHref, useFeature, useFeatures } from "../../lib/features";
import { emailLine } from "../../lib/person-email";
import { EmailNote } from "../../components/EmailNote";
import { roleLabel } from "../../lib/agent-roles";
import type { RoleCosts, RoleLimits } from "../../lib/token-limit";
import { radius, space, typography, useTheme, createThemedStyles, nameDirection, pressedDim } from "../../lib/theme";

export default function Members() {
  const styles = useStyles();
  // Tapping the tab you're already on scrolls back to the top.
  const scrollRef = useRef<FlatList<Person>>(null);
  useScrollToTop(scrollRef);
  const { colors } = useTheme();
  const { account, deepWork } = useSession();
  // Tapping a person opens a direct message; on a server without DMs the row is just a listing.
  const dms = useFeature("directMessages");
  // Deep work hides People (features.ts withDeepWork); a link or a tab left open lands where the app opens.
  const features = useFeatures();
  const { presence, connected } = useLivePresence();
  const now = useStatusNow();
  const [sort, setSort] = useState<PeopleSort>("name");
  const [directory, setDirectory] = useState<{ token: string; people: Person[]; emailChecks?: boolean; roleLimits?: RoleLimits; roleCosts?: RoleCosts } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // "Invite your manager": a name, then a one-use link to send them. Whoever joins with it becomes your manager.
  const [inviting, setInviting] = useState(false);
  const [managerName, setManagerName] = useState("");
  const [managerLink, setManagerLink] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const load = useCallback(async () => {
    if (!account) return;
    try {
      const result = await api.people(account);
      setDirectory({ token: account.token, people: result.people, emailChecks: result.emailChecks === true, roleLimits: result.tierTokenLimits, roleCosts: result.tierCosts });
      setError(null);
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't load members. Pull down to try again");
    } finally { setRefreshing(false); }
  }, [account]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!account) return null;
  if (!features.people) return <Redirect href={landingHref(features)} />;
  const people = directory?.token === account.token ? directory.people : null;
  const shown = people ? sortPeople(people, sort, presence, connected, account.user.id) : [];
  const owner = account.user.role === "owner";
  const reconnecting = !connected && people !== null;
  const emailOf = (person: Person) => owner && !person.owner ? emailLine(person, directory?.emailChecks === true) : null;
  // Tapping someone opens their page (app/person/[id].tsx): the org chart, their log, the chats you share, and for an
  // owner their role, token limit and Remove. Their chat is the button at the end of the row.
  const openPerson = (person: Person) => router.push({ pathname: "/person/[id]", params: { id: person.id } });
  // The chart (org-chart.ts): how deep each person sits and how many report to them.
  const chart = sort === "org" && people ? new Map(orgRows(people).map(row => [row.person.id, row])) : null;
  const me = people?.find(p => p.id === account.user.id) ?? null;
  const myManager = me?.managerId ? people?.find(p => p.id === me.managerId) ?? null : null;
  // Your own row says only whether you're in deep work (deep-work.ts); everyone else's says what you see of them.
  const statusOf = (person: Person) => person.id === account.user.id ? (deepWork ? "Deep work" : "") : presenceLabel(presence[person.id] ?? { ...person, online: false }, now, connected);
  // One line under the name: role or agent tier, the lifted token limit (owners only), presence.
  const describe = (person: Person, status: string) => [
    person.owner ? "Workspace owner" : person.agentTier ? roleLabel(person.agentTier) : "Member",
    // The role they chose for themselves: it describes their work and decides nothing.
    person.jobRole && person.jobRole.id !== "other" ? `Role: ${person.jobRole.label}` : null,
    owner && !person.owner && person.unlimitedTokens ? "No token limit" : null,
    status || null,
  ].filter(Boolean).join(" · ");
  const chartLine = (person: Person) => chart && people ? orgLine(person, people, chart.get(person.id)?.reports ?? 0) : "";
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
  const message = async (person: Person) => {
    if (opening) return;
    setOpening(person.id); setError(null);
    try {
      const conversation = await api.openDm(account, [person.id]);
      router.push({ pathname: "/c/[id]", params: { id: conversation.id, compose: "1" } });
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't open the conversation. Try again");
    } finally { setOpening(null); }
  };
  return <View style={styles.root}>
    <FlatList ref={scrollRef} contentInsetAdjustmentBehavior="automatic"
      data={shown}
      keyExtractor={person => person.id}
      keyboardShouldPersistTaps="handled"
      refreshControl={<BallRefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
      ListHeaderComponent={<View>
        {/* Same header as Messages and Agent: title on the left, one icon button on the right. The count sits beside the title to save a line. */}
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text accessibilityRole="header" style={styles.title}>People</Text>
            {people ? <Text style={styles.count}>{`${people.length} ${people.length === 1 ? "member" : "members"}`}</Text> : null}
          </View>
          <Text aria-hidden={!reconnecting} accessibilityLiveRegion="polite" style={[styles.status, { opacity: reconnecting ? 1 : 0 }]}>Reconnecting…</Text>
          {/* Anyone can invite: everyone shares the same team link (only an owner can replace it). */}
          <Pressable accessibilityRole="button" accessibilityLabel="Invite people" onPress={() => router.push("/invite")} style={({ pressed }) => [styles.compose, pressed && pressedDim]}>
            <AppIcon name="addPerson" size={22} color={colors.ink} />
          </Pressable>
        </View>
        {people && people.length > 1 ? <View accessibilityRole="tablist" accessibilityLabel="Sort people" style={styles.sorts}>
          {PEOPLE_SORTS.map(option => <Pressable key={option.value} accessibilityRole="tab" accessibilityState={{ selected: sort === option.value }} aria-selected={sort === option.value} onPress={() => setSort(option.value)} style={({ pressed }) => [styles.sort, sort === option.value && styles.selectedSort, pressed && { opacity: 0.7 }]}>
            <Text style={[styles.sortText, sort === option.value && styles.selectedSortText]}>{option.label}</Text>
          </Pressable>)}
        </View> : null}
        {/* The chart's own line: who you report to, and a way to bring your manager in when they aren't here yet. */}
        {sort === "org" && me && !owner ? <View style={styles.orgNote}>
          <Text testID="my-manager" style={styles.orgNoteText}>{myManager ? `You report to ${myManager.name}. They decide what your agent may reach.` : "Nobody is set as your manager yet."}</Text>
          <Button testID="invite-manager" label="Invite your manager" kind="link" onPress={() => setInviting(true)} style={styles.orgNoteAction} />
          <Button testID="open-entitlements" label="Ask for an entitlement" kind="link" onPress={() => router.push("/entitlements")} style={styles.orgNoteAction} />
        </View> : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      </View>}
      ListEmptyComponent={people === null && !error ? <SkeletonRows label="Loading members" /> : <View style={styles.empty}>
        <Text style={styles.emptyTitle}>{error ? "Couldn't load members" : "No members yet"}</Text>
        {error ? <Button label="Try again" kind="secondary" busy={refreshing} onPress={() => { setRefreshing(true); void load(); }} style={styles.emptyAction} /> : null}
      </View>}
      renderItem={({ item }) => {
        const self = item.id === account.user.id;
        const status = statusOf(item);
        const detail = describe(item, status);
        const busy = opening === item.id;
        const email = emailOf(item);
        // In the chart each level steps in, up to four levels so a deep chart still fits a phone.
        const depth = Math.min(chart?.get(item.id)?.depth ?? 0, 4);
        const reportsTo = chartLine(item);
        return <View style={[styles.rowWrap, depth ? { paddingLeft: depth * space.lg } : null]}>
          <Pressable testID={`person-${item.id}`} accessibilityRole="link" accessibilityLabel={`${item.name}${self ? ", you" : ""}, ${detail}${reportsTo ? `, ${reportsTo}` : ""}${email ? `, ${email.label}` : ""}`} accessibilityHint="Open their page" onPress={() => openPerson(item)}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}>
            <View>
              <Avatar name={item.name} userId={item.id} size={40} />
              {/* The same badge as the sidebar: green for available, the moon for deep work (deep-work.ts), so the line below never has to carry it alone. */}
              <PresenceDot status={self ? (deepWork ? "deepWork" : "off") : presenceDot(presence[item.id] ?? { ...item, online: false }, connected)} size={10} ring={colors.background} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.name}>{item.name}{self ? <Text style={styles.you}> · You</Text> : null}</Text>
              <Text style={[styles.detail, status === "Online" && styles.online]}>{detail}</Text>
              {reportsTo ? <Text testID={`org-line-${item.id}`} style={styles.detail}>{reportsTo}</Text> : null}
              {email ? <EmailNote line={email} /> : null}
            </View>
          </Pressable>
          {/* Their chat is one tap from the list too, at the end of the row. */}
          {!self && dms ? <View style={styles.trailing}>{busy ? <ActivityIndicator color={colors.blue} /> : <IconButton testID={`message-${item.id}`} icon="chat" label={`Message ${item.name}`} disabled={!!opening} onPress={() => void message(item)} color={colors.muted} />}</View> : null}
        </View>;
      }}
      contentContainerStyle={styles.content}
    />
    <Modal visible={inviting} transparent animationType="fade" onRequestClose={closeInvite}>
      <View style={styles.scrim}>
        <View accessibilityViewIsModal style={[styles.card, styles.inviteCard]}>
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
  </View>;
}
const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: space.xxl, flexGrow: 1 },
  // Header, icon button and strip measure the same as on Messages and Agent.
  header: { minHeight: 60, paddingLeft: space.side, paddingRight: space.xs, paddingVertical: space.xs, flexDirection: "row", alignItems: "center", gap: space.xs },
  title: { ...typography.title, color: colors.ink, flexShrink: 1, minWidth: 0 },
  // Same pills as the filters on Home, Chats and Agent; the tab list is labelled "Sort people" for screen readers.
  // Three pills are wider than the narrowest phone: they wrap instead of the last one being cut off at the edge.
  sorts: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, paddingHorizontal: space.side, paddingVertical: space.xs },
  sort: { minHeight: 44, paddingHorizontal: space.lg, paddingVertical: space.sm, justifyContent: "center", borderRadius: radius.pill },
  selectedSort: { backgroundColor: colors.blueSoft },
  sortText: { ...typography.bodyStrong, color: colors.muted },
  selectedSortText: { color: colors.blueDark },
  compose: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  titleRow: { flexShrink: 1, flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", columnGap: space.xs },
  count: { ...typography.caption, color: colors.muted },
  status: { ...typography.caption, marginLeft: "auto", color: colors.muted },
  error: { ...typography.caption, marginTop: space.xs, marginHorizontal: space.side, color: colors.red },
  // Rows measure the same as the Messages list: 40pt avatar, 72pt minimum, hairline between rows, 44pt trailing slot.
  rowWrap: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  row: { flex: 1, minWidth: 0, minHeight: 72, paddingLeft: space.side, paddingRight: space.xs, paddingVertical: space.sm, flexDirection: "row", alignItems: "center" },
  copy: { flex: 1, minWidth: 0, marginLeft: space.sm },
  name: { ...typography.body, ...nameDirection, color: colors.ink },
  you: { color: colors.muted },
  detail: { ...typography.caption, marginTop: space.xxs, color: colors.muted },
  online: { color: colors.blueDark },
  trailing: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  // The "Invite your manager" dialog's card.
  scrim: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: space.side, paddingVertical: space.lg, backgroundColor: colors.scrim },
  card: { width: "100%", maxWidth: 420, maxHeight: "100%", backgroundColor: colors.background, borderRadius: radius.lg, paddingVertical: space.side, overflow: "hidden" },
  cardTitle: { ...typography.heading, color: colors.ink },
  empty: { marginTop: space.xxl, paddingHorizontal: space.lg, alignItems: "center" },
  emptyTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  emptyAction: { marginTop: space.lg },
  // The chart's note above the list, and the "Invite your manager" dialog.
  orgNote: { paddingHorizontal: space.side, paddingTop: space.xs },
  orgNoteText: { ...typography.caption, color: colors.muted },
  orgNoteAction: { alignSelf: "flex-start", marginLeft: -space.side },
  inviteCard: { paddingHorizontal: space.side, gap: space.sm },
  inviteNote: { ...typography.body, color: colors.muted },
  inviteLabel: { ...typography.label, color: colors.muted },
  inviteInput: controls.input,
  inviteLink: { ...typography.body, color: colors.ink },
  inviteError: { ...typography.caption, color: colors.red },
}));
