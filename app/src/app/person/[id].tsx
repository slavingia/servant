import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { Redirect, router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Avatar } from "../../components/Messaging";
import { Button, ButtonGroup } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { AppIcon } from "../../components/AppIcon";
import { PresenceDot, useStatusNow } from "../../components/Presence";
import { ServeLoader } from "../../components/ServeLoader";
import { api, ServerError, type Conversation, type Person, type TodoItem } from "../../lib/server";
import { useLivePresence } from "../../lib/live";
import { canChangeManager, managerChoices } from "../../lib/org-chart";
import { orgAround, personLog, sharedChats } from "../../lib/person-page";
import { presenceDot, presenceLabel } from "../../lib/message-status";
import { useSession } from "../../lib/session";
import { landingHref, useFeature, useFeatures } from "../../lib/features";
import { emailLine } from "../../lib/person-email";
import { EmailNote } from "../../components/EmailNote";
import { AGENT_ROLES, roleLabel } from "../../lib/agent-roles";
import { STAGE_LABEL } from "../../lib/todo-list";
import { chosenLimit, costNote, limitApplies, limitChange, limitRows, limitSummary, roleCostLine, unbroken, type LimitChoice, type RoleCosts, type RoleLimits } from "../../lib/token-limit";
import { radius, space, typography, useTheme, createThemedStyles } from "../../lib/theme";

// How many of their open log entries the page lists before "See all in the Log".
const LOG_SHOWN = 8;

// One titled block of the page. On a wide window the blocks sit in two columns.
function Card({ title, note, action, children, testID }: { title: string; note?: string; action?: React.ReactNode; children: React.ReactNode; testID?: string }) {
  const styles = useStyles();
  return <View testID={testID} style={styles.card}>
    <View style={styles.cardHead}>
      <Text accessibilityRole="header" style={styles.cardTitle}>{title}</Text>
      {action}
    </View>
    {note ? <Text style={styles.cardNote}>{note}</Text> : null}
    {children}
  </View>;
}

// A row that goes somewhere: a person in the chart, a log entry, a chat.
function LinkRow({ label, detail, onPress, leading, current, testID }: { label: string; detail?: string; onPress?: () => void; leading?: React.ReactNode; current?: boolean; testID?: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <Pressable testID={testID} accessibilityRole={onPress ? "link" : undefined} accessibilityLabel={[label, detail].filter(Boolean).join(", ")} aria-current={current ? "page" : undefined}
    disabled={!onPress} onPress={onPress} style={({ pressed }) => [styles.linkRow, current && styles.linkRowCurrent, pressed && { backgroundColor: colors.surface }]}>
    {leading}
    <View style={styles.optionCopy}>
      <Text style={[styles.optionLabel, current && styles.optionOn]}>{label}</Text>
      {detail ? <Text style={styles.optionHint}>{detail}</Text> : null}
    </View>
    {onPress ? <AppIcon name="chevronRight" size={16} color={colors.muted} /> : null}
  </Pressable>;
}

/**
 * A person's page: what tapping someone on People opens. Who they are and how to reach them, where they sit in the
 * org chart, their open log entries and the chats you share, and for an owner what their agent may do, their daily
 * token limit and Remove. Their manager can hand them on from here too. The chat is one tap away (Message).
 */
export default function PersonPage() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { account, deepWork } = useSession();
  const dms = useFeature("directMessages");
  const features = useFeatures();
  const { presence, connected } = useLivePresence();
  const now = useStatusNow();
  const [directory, setDirectory] = useState<{ token: string; people: Person[]; emailChecks?: boolean; roleLimits?: RoleLimits; roleCosts?: RoleCosts } | null>(null);
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [entries, setEntries] = useState<TodoItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [choosingManager, setChoosingManager] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const load = useCallback(async () => {
    if (!account) return;
    // The directory decides the page; the chats and the log fill in their blocks when they come, and one failing leaves the rest.
    const people = api.people(account).then(result => {
      setDirectory({ token: account.token, people: result.people, emailChecks: result.emailChecks === true, roleLimits: result.tierTokenLimits, roleCosts: result.tierCosts });
      setError(null);
    }).catch(e => setError(e instanceof ServerError ? e.message : "Couldn't load this person. Go back and try again"));
    const conversations = api.conversations(account).then(setChats).catch(() => setChats([]));
    const log = api.todos(account, { status: "all" }).then(r => setEntries(r.todos)).catch(() => setEntries([]));
    await Promise.all([people, conversations, log]);
  }, [account]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!account) return null;
  if (!features.people) return <Redirect href={landingHref(features)} />;
  const people = directory?.token === account.token ? directory.people : null;
  const person = people?.find(p => p.id === id) ?? null;
  if (!people) return <View style={styles.root}>{error ? <Text accessibilityRole="alert" style={[styles.error, styles.pad]}>{error}</Text> : <ServeLoader />}</View>;
  if (!person) return <View style={[styles.root, styles.pad]}>
    <Stack.Screen options={{ title: "Person" }} />
    <Text style={styles.cardTitle}>They're not on {account.serverName}</Text>
    <Text style={styles.cardNote}>They may have been removed. People lists everyone who is</Text>
    <Button label="Back to People" kind="secondary" onPress={() => router.replace("/members")} style={styles.emptyAction} />
  </View>;

  const self = person.id === account.user.id;
  const owner = account.user.role === "owner";
  const viewer = { id: account.user.id, owner };
  const ownerManages = owner && !self && !person.owner;
  const mayHandOn = !self && canChangeManager(person, viewer);
  const status = self ? (deepWork ? "Deep work" : "") : presenceLabel(presence[person.id] ?? { ...person, online: false }, now, connected);
  const email = owner && !person.owner ? emailLine(person, directory?.emailChecks === true) : null;
  const org = orgAround(people, person.id);
  const manager = org.above[org.above.length - 1] ?? null;
  const log = entries ? personLog(entries, person.id) : null;
  const shared = chats ? sharedChats(chats, person.id, account.user.id) : null;
  const roleCost = directory?.roleCosts?.[String(person.agentTier ?? 0)];
  const twoColumns = width >= 880;
  const open = (to: Person) => { if (to.id !== person.id) router.push({ pathname: "/person/[id]", params: { id: to.id } }); };
  const update = (changed: Partial<Person>) => setDirectory(d => d && { ...d, people: d.people.map(p => p.id === person.id ? { ...p, ...changed } : p) });

  const message = async () => {
    if (opening) return;
    setOpening(true); setError(null);
    try {
      const conversation = await api.openDm(account, [person.id]);
      router.push({ pathname: "/c/[id]", params: { id: conversation.id, compose: "1" } });
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't open the conversation. Try again");
    } finally { setOpening(false); }
  };
  // Owners choose what each person's agent may do: none, file bug reports, build prototypes, or everything.
  const setTier = async (tier: number) => {
    if (saving || (person.agentTier ?? 0) === tier) return;
    setSaving(true); setError(null);
    try {
      const { person: updated } = await api.setAgentTier(account, person.id, tier);
      update({ agentTier: updated.agentTier, vibeCoder: updated.vibeCoder });
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't change what their agent can do. Try again");
    } finally { setSaving(false); }
  };
  // Owners set someone's daily agent limit: their role's own, a fixed step, or none (token-limit.ts).
  const setLimit = async (choice: LimitChoice) => {
    if (saving || chosenLimit(person)?.key === choice.key) return;
    setSaving(true); setError(null);
    try {
      const { person: updated } = await api.setDailyLimit(account, person.id, limitChange(choice));
      update({ unlimitedTokens: !!updated.unlimitedTokens, tokenLimit: updated.tokenLimit ?? undefined });
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't change their limit. Try again");
    } finally { setSaving(false); }
  };
  // An owner, or the person's current manager, hands them to another manager. The server refuses a loop.
  const setManagerOf = async (managerId: string) => {
    if (saving || person.managerId === managerId) return;
    setSaving(true); setError(null);
    try {
      await api.setManager(account, person.id, managerId);
      update({ managerId });
      setChoosingManager(false);
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't change their manager. Try again");
    } finally { setSaving(false); }
  };
  const remove = async () => {
    if (removeBusy) return;
    setRemoveBusy(true); setRemoveError(null);
    try {
      await api.removePerson(account, person.id);
      setRemoving(false);
      router.replace("/members");
    } catch (e) {
      setRemoveError(e instanceof ServerError ? e.message : "Couldn't remove them. Try again");
    } finally { setRemoveBusy(false); }
  };

  const roleLine = [
    person.owner ? "Workspace owner" : person.agentTier ? roleLabel(person.agentTier) : "Member",
    person.jobRole && person.jobRole.id !== "other" ? person.jobRole.label : null,
  ].filter(Boolean).join(" · ");

  const orgCard = <Card key="org" testID="person-org" title="Org chart" note={self ? "Your manager decides what your agent may reach." : `Their manager decides what ${person.name}'s agent may reach.`}
    action={mayHandOn ? <Button testID="change-manager" label={choosingManager ? "Cancel" : "Change manager"} kind="link" compact onPress={() => setChoosingManager(v => !v)} /> : undefined}>
    {choosingManager ? <View accessibilityRole="radiogroup" accessibilityLabel="Manager">
      {managerChoices(people, person.id).map(choice => {
        const on = person.managerId === choice.id;
        return <Pressable key={choice.id} testID={`manager-${choice.id}-${person.id}`} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: saving }} aria-checked={on}
          accessibilityLabel={`${choice.name} manages ${person.name}`} disabled={saving} onPress={() => void setManagerOf(choice.id)} style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.surface }]}>
          <View style={styles.optionCopy}>
            <Text style={[styles.optionLabel, on && styles.optionOn]}>{choice.name}</Text>
            {choice.owner ? <Text style={styles.optionHint}>Workspace owner</Text> : null}
          </View>
          {on ? <AppIcon name="check" size={20} color={colors.blue} /> : null}
        </Pressable>;
      })}
    </View> : <View>
      {/* Top down: the managers above, this person, then who reports to them. Each step in is one level. */}
      {org.above.map((p, i) => <View key={p.id} style={{ paddingLeft: Math.min(i, 3) * space.md }}>
        <LinkRow testID={`org-up-${p.id}`} label={p.name} detail={p === manager ? "Manager" : p.owner ? "Workspace owner" : undefined} onPress={() => open(p)} leading={<Avatar name={p.name} userId={p.id} size={28} />} />
      </View>)}
      <View style={{ paddingLeft: Math.min(org.above.length, 3) * space.md }}>
        <LinkRow label={self ? `${person.name} (you)` : person.name} detail={org.above.length ? undefined : "Nobody above them"} current leading={<Avatar name={person.name} userId={person.id} size={28} />} />
      </View>
      {org.reports.map(p => <View key={p.id} style={{ paddingLeft: Math.min(org.above.length + 1, 4) * space.md }}>
        <LinkRow testID={`org-report-${p.id}`} label={p.name} detail="Reports to them" onPress={() => open(p)} leading={<Avatar name={p.name} userId={p.id} size={28} />} />
      </View>)}
      {!org.reports.length ? <Text style={styles.cardNote}>{self ? "Nobody reports to you" : "Nobody reports to them"}</Text> : null}
    </View>}
  </Card>;

  const logCard = <Card key="log" testID="person-log" title="Log" note={log ? [`${log.open.length} open`, log.doneLately ? `${log.doneLately} done in the last 30 days` : null].filter(Boolean).join(" · ") : undefined}
    action={log && log.open.length > LOG_SHOWN ? <Button label="See all" kind="link" compact onPress={() => router.push("/todos")} /> : undefined}>
    {!log ? <ActivityIndicator color={colors.blue} style={styles.loading} />
      : !log.open.length ? <Text style={styles.cardNote}>{self ? "Nothing open is assigned to you" : "Nothing open is assigned to them that you can see"}</Text>
      : log.open.slice(0, LOG_SHOWN).map(entry => <LinkRow key={entry.id} testID={`person-log-${entry.id}`} label={entry.key ? `${entry.key}  ${entry.text}` : entry.text}
        detail={[entry.blocked ? "Blocked" : STAGE_LABEL[entry.stage ?? "todo"], entry.projectName, entry.due ? `Due ${entry.due}` : null].filter(Boolean).join(" · ")}
        onPress={() => router.push({ pathname: "/todos", params: { id: entry.id } })} />)}
  </Card>;

  const chatsCard = self ? null : <Card key="chats" testID="person-chats" title="Chats">
    {!shared ? <ActivityIndicator color={colors.blue} style={styles.loading} />
      : !shared.length ? <Text style={styles.cardNote}>You don't share a channel with them yet</Text>
      : shared.slice(0, 12).map(chat => <LinkRow key={chat.id} testID={`person-chat-${chat.id}`}
        label={chat.kind === "channel" ? `#${chat.title}` : chat.members?.length === 2 ? "Direct message" : chat.title}
        detail={chat.kind === "channel" ? `${chat.memberCount} ${chat.memberCount === 1 ? "member" : "members"}` : chat.members?.length === 2 ? undefined : "Group message"}
        leading={<View style={styles.chatGlyph}><AppIcon name={chat.kind === "channel" ? (chat.private ? "lock" : "hash") : "chat"} size={16} color={colors.muted} /></View>}
        onPress={() => router.push({ pathname: "/c/[id]", params: { id: chat.id } })} />)}
  </Card>;

  const roleCard = ownerManages ? <Card key="role" testID="person-role" title="What their agent can do">
    <View accessibilityRole="radiogroup" accessibilityLabel="What their agent can do">
      {AGENT_ROLES.map(t => {
        const on = (person.agentTier ?? 0) === t.tier;
        // What the role comes with: its own daily limit, about what a day of it costs, and its agent's model.
        const cost = roleCostLine(t.tier, directory?.roleLimits, directory?.roleCosts);
        return <Pressable key={t.tier} testID={`tier-${t.tier}-${person.id}`} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: saving }} aria-checked={on} accessibilityLabel={`${t.label}: ${person.name}`} accessibilityHint={[t.hint, cost].filter(Boolean).join(". ")}
          disabled={saving} onPress={() => void setTier(t.tier)} style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.surface }]}>
          <View style={styles.optionCopy}>
            <Text style={[styles.optionLabel, on && styles.optionOn]}>{t.label}</Text>
            {t.hint ? <Text style={styles.optionHint}>{t.hint}</Text> : null}
            {cost ? <Text testID={`tier-cost-${t.tier}`} style={styles.optionHint}>{unbroken(cost)}</Text> : null}
          </View>
          {on ? <AppIcon name="check" size={20} color={colors.blue} /> : null}
        </Pressable>;
      })}
    </View>
  </Card> : null;

  // One list, like the roles: a limit and "no limit" can never both look chosen, and each row says what it means.
  const limitCard = ownerManages && limitApplies(person) ? <Card key="limit" testID="person-limit" title="Daily token limit" note={limitSummary(person, directory?.roleLimits, directory?.roleCosts)}>
    <Text style={styles.cardNote}>The most their agent can use in a day. It stops at the limit and starts again at midnight.</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel="Daily token limit">
      {limitRows(person, directory?.roleLimits, directory?.roleCosts).map(row => {
        const on = chosenLimit(person)?.key === row.key;
        return <Pressable key={row.key} testID={`limit-${row.key}-${person.id}`} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: saving }} aria-checked={on} accessibilityLabel={`${row.title}: ${person.name}`} accessibilityHint={row.hint} disabled={saving}
          onPress={() => void setLimit(row)} style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.surface }]}>
          <View style={styles.optionCopy}>
            <Text style={[styles.optionLabel, on && styles.optionOn]}>{row.title}</Text>
            {row.hint ? <Text style={styles.optionHint}>{row.hint}</Text> : null}
          </View>
          {on ? <AppIcon name="check" size={20} color={colors.blue} /> : null}
        </Pressable>;
      })}
    </View>
    {/* What the dollar figures assume, once, under the amounts they sit beside. */}
    {costNote(roleCost) ? <Text testID="limit-cost-note" style={styles.cardNote}>{costNote(roleCost)}</Text> : null}
  </Card> : null;

  const removeCard = ownerManages ? <Card key="remove" testID="person-remove" title={`Remove from ${account.serverName}`} note="They're signed out of every device right away. Their messages stay.">
    <ButtonGroup><Button testID={`remove-${person.id}`} label="Remove" accessibilityLabel={`Remove ${person.name}`} kind="danger" onPress={() => { setRemoveError(null); setRemoving(true); }} /></ButtonGroup>
  </Card> : null;

  // Two columns on a wide window: the person's work on the left, what an owner sets on the right.
  const left = [orgCard, logCard, chatsCard].filter(Boolean);
  const right = [roleCard, limitCard, removeCard].filter(Boolean);
  return <View style={styles.root}>
    <Stack.Screen options={{ title: self ? "You" : person.name }} />
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
      <View style={styles.hero}>
        <View>
          <Avatar name={person.name} userId={person.id} size={72} />
          <PresenceDot status={self ? (deepWork ? "deepWork" : "off") : presenceDot(presence[person.id] ?? { ...person, online: false }, connected)} size={16} ring={colors.background} />
        </View>
        <View style={styles.heroCopy}>
          <Text accessibilityRole="header" style={styles.name}>{person.name}</Text>
          <Text style={styles.detail}>{roleLine}</Text>
          {status ? <Text style={[styles.detail, status === "Online" && styles.online]}>{status}</Text> : null}
          {manager ? <Text testID="person-reports-to" style={styles.detail}>Reports to {manager.name}</Text> : null}
          {email ? <EmailNote line={email} /> : null}
          {owner && !person.owner && person.unlimitedTokens ? <Text style={styles.detail}>No token limit</Text> : null}
        </View>
      </View>
      <ButtonGroup style={styles.actions}>
        {!self && dms ? <Button testID="person-message" label="Message" busy={opening} onPress={() => void message()} /> : null}
        {self ? <Button label="Edit your profile" kind="secondary" onPress={() => router.push("/you")} /> : null}
        {saving ? <ActivityIndicator color={colors.blue} /> : null}
      </ButtonGroup>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <View style={[styles.columns, twoColumns && styles.columnsWide]}>
        <View style={[styles.column, twoColumns && styles.columnWide]}>{left}</View>
        {right.length ? <View style={[styles.column, twoColumns && styles.columnWide]}>{right}</View> : null}
      </View>
    </ScrollView>
    <ConfirmDialog visible={removing} title={`Remove ${person.name}?`}
      description={`They're signed out of every device right away and can't use ${account.serverName} again unless you invite them back. Their messages stay, and #general notes that they left.`}
      confirmLabel="Remove" busy={removeBusy} error={removeError}
      onCancel={() => { setRemoving(false); setRemoveError(null); }} onConfirm={() => void remove()} />
  </View>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  pad: { padding: space.side },
  content: { padding: space.side, paddingBottom: space.xxl, width: "100%", maxWidth: 1080, alignSelf: "center" },
  hero: { flexDirection: "row", alignItems: "center", gap: space.md },
  heroCopy: { flex: 1, minWidth: 0 },
  name: { ...typography.title, color: colors.ink },
  detail: { ...typography.caption, marginTop: space.xxs, color: colors.muted },
  online: { color: colors.blueDark },
  actions: { marginTop: space.md },
  error: { ...typography.caption, marginTop: space.sm, color: colors.red },
  columns: { marginTop: space.lg, gap: space.md },
  columnsWide: { flexDirection: "row", alignItems: "flex-start" },
  column: { gap: space.md },
  columnWide: { flex: 1, minWidth: 0 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: radius.lg, paddingVertical: space.sm, overflow: "hidden" },
  cardHead: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, paddingHorizontal: space.side },
  cardTitle: { ...typography.heading, color: colors.ink, flexShrink: 1, minWidth: 0 },
  cardNote: { ...typography.caption, color: colors.muted, paddingHorizontal: space.side, paddingBottom: space.xs },
  loading: { marginVertical: space.md },
  linkRow: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.side, paddingVertical: space.xs },
  linkRowCurrent: { backgroundColor: colors.blueSoft, borderRadius: radius.md, marginHorizontal: space.xs, paddingHorizontal: space.xs },
  chatGlyph: { width: 28, alignItems: "center" },
  option: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.side, paddingVertical: space.xs },
  optionCopy: { flex: 1, minWidth: 0 },
  optionLabel: { ...typography.body, color: colors.ink },
  optionOn: { ...typography.bodyStrong },
  optionHint: { ...typography.caption, color: colors.muted },
  emptyAction: { marginTop: space.lg, alignSelf: "flex-start" },
}));

