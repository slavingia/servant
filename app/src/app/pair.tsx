import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Link, router, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApproveFromPhone } from "../components/ApproveFromPhone";
import { Button } from "../components/Button";
import { CheckBox } from "../components/CheckBox";
import { ServeLoader } from "../components/ServeLoader";
import { isDesktop, watchDesktopInvites } from "../lib/desktop";
import { suggestEmail } from "../lib/email-nudge";
import { parseSignedIn, type Invite } from "../lib/invite";
import { LANDING } from "../lib/landing";
import { describeJoinError } from "../lib/join-errors";
import { nameFromEmail } from "../lib/name-from-email";
import { deviceLabel, finishSignIn, pair, previewInvite, sendEmailCode, ServerError, startSignIn, type Account, type EmailProof, type InvitePreview, type SignInProof } from "../lib/server";
import { useSession } from "../lib/session";
import { forgetSignIn, keepSignIn, pendingSignIn } from "../lib/sign-in";
import { TERMS_CHECKS, termsAcceptance, termsLinks } from "../lib/terms";
import { createThemedStyles, linkUnderline, pressedDim, space, typography, useTheme } from "../lib/theme";

type Problem = { code: string; message: string; signIn?: boolean };
const problemOf = (e: unknown): Problem => e instanceof ServerError
  ? { code: e.code, message: e.message, signIn: e.details.signIn === true }
  : { code: "network", message: "Couldn't reach the server" };

// Opened by an invite or sign-in link, the scanner, or the box on Welcome. The server says what the link is for, so
// this is one page: whose team it is, only what is missing (a name, a work email), the agreement, and one button. A
// server that checks work emails adds the code it sends. An older server can't say, so it is asked by trying, and what
// it turns out to need appears on the same page. A server people sign in to with Login.gov sends them there first, and
// they come back here with `done`: the link they started from was kept on this device (sign-in.ts).
type Kept = { done: string; invite: Invite; proof: SignInProof; email: string; name: string };
export default function Pair() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ code?: string; key?: string; d?: string; server?: string; hub?: string; done?: string }>();
  const done = params.done || "";
  const [kept, setKept] = useState<Kept | null>(null);
  const back = done && kept?.done === done ? kept : null;
  const code = back?.invite.code ?? String(params.code || ""), key = back?.invite.serverKey ?? params.key, discovery = back?.invite.discovery ?? (params.d || undefined);
  // Links from the server still say "hub" so builds 2 and 3 can read them.
  const server = back?.invite.server ?? (params.server || params.hub || undefined);
  const { account, setAccount } = useSession();
  const returning = !!done && !back;
  const incomplete = !returning && ((!code && !key) || (!discovery && !server));

  const [attempt, setAttempt] = useState(0);
  const asked = [code, key, discovery, server, attempt].join("|");
  const [answer, setAnswer] = useState<{ asked: string; link?: InvitePreview; problem?: Problem } | null>(null);
  useEffect(() => {
    if (incomplete || returning) return;
    let current = true;
    previewInvite({ code, serverKey: key, discovery, server })
      .then(link => { if (current) setAnswer({ asked, link }); }, e => { if (current) setAnswer({ asked, problem: problemOf(e) }); });
    return () => { current = false; };
  }, [asked, incomplete, returning, code, key, discovery, server]);
  const here = answer?.asked === asked ? answer : null, link = here?.link;

  const [failed, setFailed] = useState<Problem | null>(null);
  // Back from the provider: the link this started from, and whose account it is.
  useEffect(() => {
    if (!done) return;
    let current = true;
    void (async () => {
      const pending = await pendingSignIn();
      try {
        if (!pending) throw new ServerError("That sign-in expired", 0, "sign_in_expired");
        const proof = { id: pending.id, secret: pending.secret, done };
        const who = await finishSignIn(pending.invite, proof);
        if (current) setKept({ done, invite: pending.invite, proof, email: who.email, name: who.name });
      } catch (e) { if (current) setFailed(problemOf(e)); }
    })();
    return () => { current = false; };
  }, [done, attempt]);
  // The Mac app is handed the way back by the system, not by its address bar.
  useEffect(() => watchDesktopInvites(link => { const given = parseSignedIn(link); if (given) router.navigate({ pathname: "/pair", params: { done: given } }); }), []);
  const [step, setStep] = useState<"form" | "code" | "approve">("form");
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState<string[]>([]);
  const [wantsName, setWantsName] = useState(false);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [taken, setTaken] = useState(false);
  const [wantsEmail, setWantsEmail] = useState(false);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [challenge, setChallenge] = useState("");
  const [digits, setDigits] = useState("");
  const [proof, setProof] = useState<EmailProof | undefined>(undefined);

  const invite = () => ({ code, serverKey: key, discovery, server });
  const leave = () => account ? router.replace(LANDING) : router.dismissTo("/welcome");
  const another = () => router.dismissTo(account ? "/join-server" : { pathname: "/welcome", params: { new: "1" } });
  const provider = link?.signInWith && !back ? link.signInWith : "";
  const team = link?.team || "your team", signIn = !!link?.signIn;
  const askEmail = (!!link?.needsEmail || wantsEmail) && !proof;
  // With work emails on, someone the server already knows by theirs is signed in and never asked for a name.
  const askName = wantsName || (!!link?.known && !signIn && !link.name && !askEmail && !proof && !back?.name);

  const signedIn = (a: Account) => {
    void forgetSignIn();
    setAccount(a);
    router.replace(LANDING);
  };
  const sendCode = async () => {
    setEmailError(null); setBusy(true);
    try {
      const out = await sendEmailCode(invite(), email.trim());
      setChallenge(out.challenge); setEmail(out.email); setDigits(""); setStep("code");
    } catch (e) {
      if (e instanceof ServerError && /^(invite_|invalid_invite|rate_limited|encryption_required)/.test(e.code)) setFailed(problemOf(e));
      else setEmailError(e instanceof ServerError ? e.message : "Couldn't send the code. Check your connection and try again");
    } finally { setBusy(false); }
  };
  const goSignIn = async () => {
    setFailed(null); setBusy(true);
    try {
      // Starting over after a sign-in that didn't work begins from the same link.
      const from = code || key ? invite() : (await pendingSignIn())?.invite;
      if (!from) { another(); return; }
      const started = await startSignIn(from);
      await keepSignIn({ id: started.id, secret: started.secret, invite: from, until: Date.now() + started.expiresInSeconds * 1000 });
      if (Platform.OS === "web" && !isDesktop()) { window.location.assign(started.url); return; }
      if (isDesktop()) { await Linking.openURL(started.url); return; }
      const result = await WebBrowser.openAuthSessionAsync(started.url, "servant://pair");
      const given = result.type === "success" ? parseSignedIn(result.url) : null;
      if (given) router.replace({ pathname: "/pair", params: { done: given } });
    } catch (e) { setFailed(problemOf(e)); }
    finally { setBusy(false); }
  };
  const join = async (withProof = proof) => {
    setFailed(null); setNameError(null); setEmailError(null); setTaken(false); setBusy(true);
    try { signedIn(await pair(invite(), askName ? name.trim() : undefined, termsAcceptance(), withProof, back?.proof)); }
    catch (e) {
      const problem = problemOf(e);
      if (problem.code === "email_required") { setWantsEmail(true); setStep("form"); }
      else if (problem.code === "email_code_wrong") { setProof(undefined); setEmailError(problem.message); }
      else if (problem.code === "email_code_expired") { setProof(undefined); setEmailError(problem.message); setStep("form"); }
      else if (problem.code === "name_required") { setName(n => n || nameFromEmail(back?.email || email)); setWantsName(true); if (!withProof && !back) setNameError("Enter your name to join."); setStep("form"); }
      else if (problem.code === "name_taken") { setWantsName(true); setTaken(true); setNameError(`${name.trim()} is already on ${team}. If that isn't you, add an initial.`); setStep("form"); }
      else setFailed(problem);
    } finally { setBusy(false); }
  };

  const problem = incomplete ? { code: "invalid_invite", message: "That link is incomplete" } : failed ?? here?.problem ?? null;
  if (problem) {
    const said = describeJoinError(problem.code, problem.message, { existing: problem.signIn || signIn });
    const act = () => {
      if (said.action === "sign-in") void goSignIn();
      else if (said.action === "retry") { if (failed && back) void join(); else if (failed && provider) void goSignIn(); else if (failed && !done) void join(); else { setFailed(null); setAttempt(n => n + 1); } }
      else if (said.action === "back") leave();
      else another();
    };
    return <View style={styles.center}>
      <Text accessibilityRole="header" style={[styles.title, styles.centered]}>{said.title}</Text>
      <Text accessibilityRole="alert" style={[styles.body, styles.centered]}>{said.message}</Text>
      <Button label={said.actionLabel} busy={busy} onPress={act} style={styles.wideAction} />
      {said.action !== "back" ? <Button label={account ? "Back to Servant" : "Back"} kind="link" onPress={leave} style={styles.after} /> : null}
    </View>;
  }
  if (!link) return <View style={styles.center}>
    <ServeLoader size="large" />
    <Text style={[styles.body, styles.centered]}>{done ? "Signing you in…" : "Opening your link…"}</Text>
  </View>;

  const page = (children: React.ReactNode) => <KeyboardAvoidingView style={[styles.root, { paddingTop: insets.top }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </KeyboardAvoidingView>;

  if (provider) return page(<>
    <Text accessibilityRole="header" style={styles.title}>{signIn ? `Sign in to ${team}` : `Join ${team}`}</Text>
    <Text style={styles.body}>{link.name ? `This link is for ${link.name}. Sign in with the account that has your work email.` : "Use the account that has your work email."}</Text>
    <Button testID="sign-in-with" label={`Sign in with ${provider}`} onPress={() => void goSignIn()} busy={busy} style={styles.action} />
    {isDesktop() ? <Text style={styles.hint}>Your browser opens. When you finish there, it brings you back here.</Text> : null}
    <Button label="Cancel" kind="link" onPress={leave} style={styles.after} />
  </>);

  if (step === "approve") return page(<>
    <Text accessibilityRole="header" style={styles.title}>Sign in from your other device</Text>
    <Text style={styles.body}>{`Approve this device where you're already signed in to ${team}.`}</Text>
    <ApproveFromPhone workspace={{ server: server ?? "", serverKey: key ?? "", discovery }} device={deviceLabel()} onSignedIn={a => { suggestEmail(email); signedIn(a); }}>
      <Button label="Back" kind="link" onPress={() => setStep("form")} style={styles.after} />
    </ApproveFromPhone>
  </>);

  if (step === "code") {
    const ready = digits.length === 6;
    const submit = () => { const made = { challenge, code: digits }; setProof(made); void join(made); };
    return page(<>
      <Text accessibilityRole="header" style={styles.title}>Enter your code</Text>
      <Text style={styles.body}>{`We sent a six-digit code to ${email}. It works for ten minutes.`}</Text>
      <Text style={styles.label}>Code</Text>
      <TextInput testID="join-code" accessibilityLabel="Six-digit code" value={digits} onChangeText={t => { setDigits(t.replace(/\D/g, "").slice(0, 6)); setEmailError(null); }} placeholder="123456" placeholderTextColor={colors.muted}
        style={styles.input} autoFocus keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" returnKeyType="join" onSubmitEditing={() => ready && submit()} />
      {emailError ? <Text accessibilityRole="alert" style={styles.error}>{emailError}</Text> : null}
      <Button label="Continue" onPress={submit} busy={busy} disabled={!ready} style={styles.action} />
      <Button label="Use another email or send a new code" kind="link" onPress={() => { setEmailError(null); setStep("form"); }} style={styles.after} />
    </>);
  }

  const legal = termsLinks(link.serverUrl);
  const ready = !!legal && agreed.length === TERMS_CHECKS.length && (!askName || !!name.trim()) && (!askEmail || /\S+@\S+\.\S+/.test(email.trim()));
  const submit = () => { if (ready && !busy) void (askEmail ? sendCode() : join()); };
  const toggle = (id: string) => setAgreed(a => a.includes(id) ? a.filter(x => x !== id) : [...a, id]);
  return page(<>
    <Text accessibilityRole="header" style={styles.title}>{signIn || back?.name ? `Sign in to ${team}` : `Join ${team}`}</Text>
    {back && !link.name ? <Text testID="join-as" style={styles.body}>{back.name ? `You're signed in as ${back.name}, ${back.email}.` : `You're signed in as ${back.email}.`}</Text> : null}
    {link.name ? <Text testID="join-as" style={styles.body}>{signIn ? `You'll be signed in as ${link.name}.` : `You'll join as ${link.name}.`}</Text> : null}
    {askEmail ? <>
      <Text style={styles.label}>Work email</Text>
      <TextInput testID="join-email" accessibilityLabel="Work email" value={email} onChangeText={t => { setEmail(t); setEmailError(null); }} placeholder="you@example.gov" placeholderTextColor={colors.muted}
        style={styles.input} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" returnKeyType="next" onSubmitEditing={submit} />
      {emailError ? <Text accessibilityRole="alert" style={styles.error}>{emailError}</Text> : <Text style={styles.hint}>{"We'll email you a code to confirm it's you."}</Text>}
    </> : null}
    {askName ? <>
      <Text style={styles.label}>Your name</Text>
      <TextInput testID="join-name" accessibilityLabel="Your name" value={name} onChangeText={t => { setName(t); setNameError(null); setTaken(false); }} placeholder="First and last name" placeholderTextColor={colors.muted}
        style={styles.input} autoComplete="name" textContentType="name" maxLength={80} returnKeyType="join" onSubmitEditing={submit} />
      {nameError ? <Text accessibilityRole="alert" style={styles.error}>{nameError}</Text> : null}
      {taken ? <Button label="That's me. Sign in from my other device" kind="link" onPress={() => setStep("approve")} style={styles.start} /> : null}
      {taken && proof ? <Button label="Use another work email" kind="link" onPress={() => { setProof(undefined); setWantsEmail(true); setWantsName(false); setTaken(false); setNameError(null); }} style={styles.start} /> : null}
    </> : null}
    <View style={styles.checks}>
      {TERMS_CHECKS.map(c => {
        const on = agreed.includes(c.id);
        return <Pressable key={c.id} testID={`agree-${c.id}`} accessibilityRole="checkbox" aria-checked={on} accessibilityState={{ checked: on }} accessibilityLabel={c.label} accessibilityHint={c.detail} onPress={() => toggle(c.id)} style={({ pressed }) => [styles.check, pressed && pressedDim]}>
          <CheckBox on={on} style={styles.box} />
          <View style={styles.checkText}>
            <Text style={styles.checkLabel}>{c.label}</Text>
            <Text style={styles.checkDetail}>{c.detail}</Text>
          </View>
        </Pressable>;
      })}
    </View>
    {legal ? <View style={styles.links}>
      <Link href={legal.terms} target="_blank" style={styles.link}>Terms of Service</Link>
      <Link href={legal.privacy} target="_blank" style={styles.link}>Privacy policy</Link>
    </View> : <Text accessibilityRole="alert" style={styles.error}>{"Couldn't find your server's terms. Ask for a new link."}</Text>}
    <Button testID="join" label={askEmail ? "Email me a code" : signIn || back?.name ? "Agree and sign in" : "Agree and join"} onPress={submit} busy={busy} disabled={!ready} style={styles.action} />
    <Button label="Cancel" kind="link" onPress={leave} style={styles.after} />
  </>);
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  page: { padding: space.side, paddingTop: space.xl, paddingBottom: space.xxl, width: "100%", maxWidth: 480, alignSelf: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.side, backgroundColor: colors.background, width: "100%", maxWidth: 480, alignSelf: "center" },
  centered: { textAlign: "center" },
  title: { ...typography.title, color: colors.ink },
  body: { ...typography.body, marginTop: space.xs, color: colors.muted },
  label: { ...typography.label, marginTop: space.lg, color: colors.ink },
  hint: { ...typography.caption, marginTop: space.xs, color: colors.muted },
  input: { ...controls.input, marginTop: space.xs },
  error: { ...typography.caption, marginTop: space.xs, color: colors.red },
  checks: { marginTop: space.md },
  check: { flexDirection: "row", gap: space.sm, paddingVertical: space.sm },
  checkText: { flex: 1, minWidth: 0 },
  box: { marginTop: 1 },
  checkLabel: { ...typography.bodyStrong, color: colors.ink },
  checkDetail: { ...typography.caption, marginTop: space.xxs, color: colors.muted },
  links: { flexDirection: "row", flexWrap: "wrap", columnGap: space.lg, marginTop: space.xs },
  link: { ...typography.caption, ...linkUnderline, color: colors.blue, paddingVertical: space.sm, minHeight: 44 },
  action: { marginTop: space.md },
  wideAction: { marginTop: space.lg, alignSelf: "stretch" },
  start: { alignSelf: "flex-start", marginLeft: -space.side },
  after: { marginTop: space.xs },
}));
