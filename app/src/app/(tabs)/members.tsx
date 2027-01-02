import { useCallback, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Redirect, router, Stack, useFocusEffect } from "expo-router";
import { AppIcon } from "../../components/AppIcon";
import { BallRefreshControl } from "../../components/BallRefreshControl";
import { Button } from "../../components/Button";
import { EmailNote } from "../../components/EmailNote";
import { Avatar } from "../../components/Messaging";
import { PresenceDot, useStatusNow } from "../../components/Presence";
import { SkeletonRows } from "../../components/Skeleton";
import { roleLabel } from "../../lib/agent-roles";
import { landingHref, useFeatures } from "../../lib/features";
import { useWideLayout } from "../../lib/layout";
import { useLivePresence } from "../../lib/live";
import { presenceDot, presenceLabel } from "../../lib/message-status";
import { findPeople } from "../../lib/people-find";
import { emailLine } from "../../lib/person-email";
import { api, ServerError, type Person } from "../../lib/server";
import { useSession } from "../../lib/session";
import { createThemedStyles, nameDirection, space, typography, useTheme } from "../../lib/theme";

// Everyone on the server, A to Z. A row opens the person's page; the button at its end starts a chat with them.
export default function Members() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { account, deepWork } = useSession();
  // Deep work hides People (features.ts withDeepWork); a link or a tab left open lands where the app opens.
  const features = useFeatures(), wide = useWideLayout();
  const { presence, connected } = useLivePresence();
  const now = useStatusNow();
  const [search, setSearch] = useState("");
  const [directory, setDirectory] = useState<{ token: string; people: Person[]; emailChecks?: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!account) return;
    try {
      const result = await api.people(account);
      setDirectory({ token: account.token, people: result.people, emailChecks: result.emailChecks === true });
      setError(null);
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't load people. Try again");
    } finally { setRefreshing(false); }
  }, [account]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!account) return null;
  if (!features.people) return <Redirect href={landingHref(features)} />;
  const people = directory?.token === account.token ? directory.people : null;
  const owner = account.user.role === "owner";
  const reconnecting = !connected && people !== null;
  const emailOf = (person: Person) => owner && !person.owner ? emailLine(person, directory?.emailChecks === true) : null;
  // Their page (app/person/[id].tsx): who they report to, the chats you share, and for an owner their role, token
  // limit and Remove.
  const openPerson = (person: Person) => router.push({ pathname: "/person/[id]", params: { id: person.id } });
  // Your own row says only whether you're in deep work (deep-work.ts); everyone else's says what you see of them.
  const statusOf = (person: Person) => person.id === account.user.id ? (deepWork ? "Deep work" : "") : presenceLabel(presence[person.id] ?? { ...person, online: false }, now, connected);
  // What their agent may do is for owners, who set it; to anyone else a person is here or not.
  const describe = (person: Person, status: string) => [
    person.id === account.user.id ? "You" : null,
    person.owner ? "Owner" : owner && person.agentTier ? roleLabel(person.agentTier) : null,
    owner && !person.owner && person.unlimitedTokens ? "No token limit" : null,
    status || null,
  ].filter(Boolean).join(" · ") || "Member";
  const invite = <Button testID="invite" label="Invite" compact onPress={() => router.push("/invite")} />;
  return <View style={styles.root}>
    {wide ? null : <Stack.Screen options={{ headerRight: () => <View style={styles.headerEnd}>{invite}</View> }} />}
    <FlatList contentInsetAdjustmentBehavior="automatic"
      data={people ? findPeople(people, search) : []}
      keyExtractor={person => person.id}
      keyboardShouldPersistTaps="handled"
      refreshControl={<BallRefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
      ListHeaderComponent={<View style={wide ? styles.topWide : styles.top}>
        {wide ? <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>People</Text>{invite}</View> : null}
        <View style={styles.find}>
          <View style={styles.findIcon}><AppIcon name="search" size={18} color={colors.muted} /></View>
          <TextInput testID="find-person" accessibilityLabel="Find a person" placeholder="Find a person" placeholderTextColor={colors.muted} value={search} onChangeText={setSearch} autoCorrect={false} autoCapitalize="none" style={styles.field} />
        </View>
        {reconnecting ? <Text accessibilityLiveRegion="polite" style={styles.status}>Reconnecting…</Text> : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      </View>}
      ListEmptyComponent={people === null && !error ? <SkeletonRows label="Loading people" /> : people === null ? <Button label="Try again" kind="secondary" busy={refreshing} onPress={() => { setRefreshing(true); void load(); }} style={styles.again} />
        : <Text style={styles.nobody}>{`Nobody here is called “${search.trim()}”`}</Text>}
      renderItem={({ item }) => {
        const self = item.id === account.user.id, status = statusOf(item), detail = describe(item, status), email = emailOf(item);
        return <View style={styles.rowWrap}>
          <Pressable testID={`person-${item.id}`} accessibilityRole="link" accessibilityLabel={`${item.name}, ${detail}${email ? `, ${email.label}` : ""}`} accessibilityHint="Open their page" onPress={() => openPerson(item)}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}>
            <View>
              <Avatar name={item.name} userId={item.id} size={36} />
              {/* The same badge as the sidebar, so the line beside it never has to carry it alone. */}
              <PresenceDot status={self ? (deepWork ? "deepWork" : "off") : presenceDot(presence[item.id] ?? { ...item, online: false }, connected)} size={10} ring={colors.background} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.name}>{item.name}</Text>
              <Text style={styles.detail}>{detail}</Text>
              {email ? <EmailNote line={email} /> : null}
            </View>
          </Pressable>
          {self ? null : <Button testID={`chat-with-${item.id}`} label="New chat" accessibilityLabel={`New chat with ${item.name}`} kind="secondary" compact onPress={() => router.push({ pathname: "/new", params: { with: item.id, name: item.name } })} />}
        </View>;
      }}
      contentContainerStyle={styles.content}
    />
  </View>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { width: "100%", maxWidth: 752, alignSelf: "center", paddingHorizontal: space.side, paddingBottom: space.xxl, flexGrow: 1 },
  headerEnd: { paddingRight: space.side },
  top: { paddingTop: space.sm, paddingBottom: space.xs },
  topWide: { paddingTop: space.xxl, paddingBottom: space.xs },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginBottom: space.md },
  title: { ...typography.title, color: colors.ink, flexShrink: 1, minWidth: 0 },
  find: { justifyContent: "center" },
  findIcon: { position: "absolute", left: space.sm, zIndex: 1, pointerEvents: "none" },
  field: { ...controls.input, paddingLeft: space.xl + space.xs },
  status: { ...typography.caption, marginTop: space.xs, color: colors.muted },
  error: { ...typography.caption, marginTop: space.xs, color: colors.red },
  again: { alignSelf: "flex-start" },
  nobody: { ...typography.body, color: colors.muted, paddingVertical: space.md },
  rowWrap: { flexDirection: "row", alignItems: "center", gap: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  row: { flex: 1, minWidth: 0, minHeight: 60, paddingVertical: space.sm, flexDirection: "row", alignItems: "center", gap: space.sm },
  copy: { flex: 1, minWidth: 0 },
  name: { ...typography.body, ...nameDirection, color: colors.ink },
  detail: { ...typography.caption, marginTop: space.xxs, color: colors.muted },
}));
