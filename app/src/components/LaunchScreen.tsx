import { Platform, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import shape from "../../launch-skeleton.json";
import { isDesktop } from "../lib/desktop";
import { useWideLayout } from "../lib/layout";
import { radius, space, createThemedStyles, useTheme } from "../lib/theme";
import { Bars, HomeListBars, SidebarRowBars } from "./HomeSkeleton";
import { SIDEBAR_WIDTH } from "./Sidebar";
import { Pulse } from "./Skeleton";

// What shows while the saved account is read: the signed-in app's shape, not a logo, so opening Servant
// looks like Servant already there. The native launch screen and the web page draw the same shapes before
// this (HomeSkeleton.tsx says where), and Home's own loading rows take over from it.
export function LaunchScreen() {
  const wide = useWideLayout();
  const { scheme } = useTheme();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Opening Servant" accessibilityState={{ busy: true }} style={styles.fill}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {wide ? <WideLaunch /> : <PhoneLaunch />}
    </View>
  );
}

const TABS = 5;

// The phone's Home: its title, the All and Unread filters, the rule under them, then sections of rows. A
// browser also gets the tab bar, which is the app's own there (WebTabBar.tsx); a phone's is the system's.
function PhoneLaunch() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.phone, { paddingTop: insets.top }]}>
      <View style={styles.phoneBody}>
        <Pulse style={styles.phoneHeader}><Bars bars={shape.header} /></Pulse>
        <View style={styles.rule} />
        <Pulse><HomeListBars /></Pulse>
      </View>
      {Platform.OS === "web" ? <View style={[styles.tabs, { height: 54 + Math.max(insets.bottom, space.xs) }]}>
        {Array.from({ length: TABS }, (_, i) => <Pulse key={i} style={styles.tab}><View style={styles.tabIcon} /><View style={styles.tabLabel} /></Pulse>)}
      </View> : null}
    </View>
  );
}

// The wide layout: the sidebar (its server's name, New chat and Search, a project, chats, then People and you at the
// foot) beside the New chat page's question and box.
function WideLaunch() {
  const styles = useStyles();
  return (
    <View style={styles.wide}>
      <View style={styles.sidebar}>
        {/* The Mac app's window controls sit over the sidebar's first 38 points (Sidebar.tsx `titlebar`). */}
        <View style={isDesktop() ? styles.titlebar : styles.browserTop} />
        <Pulse style={styles.workspace}><View style={[styles.line, styles.workspaceName]} /></Pulse>
        <Pulse style={styles.places}>
          <SidebarRowBars count={2} />
          <View style={[styles.line, styles.sectionName]} />
          <SidebarRowBars count={1} offset={1} />
          <View style={[styles.line, styles.sectionName]} />
          <SidebarRowBars count={3} glyph={false} />
        </Pulse>
        <Pulse style={styles.foot}><SidebarRowBars count={2} /></Pulse>
      </View>
      <View style={styles.pane}>
        <Pulse style={styles.column}><View style={styles.title} /><View style={styles.box} /></Pulse>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  phone: { flex: 1, backgroundColor: colors.background },
  phoneBody: { flex: 1, overflow: "hidden" },
  phoneHeader: { height: shape.dividerY },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  // WebTabBar.tsx: 6 points above 48-point tabs, an icon over a label.
  tabs: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.background },
  tab: { flex: 1, alignItems: "center" },
  tabIcon: { position: "absolute", top: 9, width: 24, height: 24, borderRadius: radius.sm, backgroundColor: colors.line },
  tabLabel: { position: "absolute", top: 38, width: 32, height: 10, borderRadius: radius.sm, backgroundColor: colors.line },

  wide: { flex: 1, flexDirection: "row", backgroundColor: colors.background },
  sidebar: { width: SIDEBAR_WIDTH, flexShrink: 0, backgroundColor: colors.surface, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line },
  titlebar: { height: 38 },
  browserTop: { height: space.xxs },
  line: { height: 12, borderRadius: radius.sm, backgroundColor: colors.line },
  // Sidebar.tsx `workspace`, a 44-point row, then its rows.
  workspace: { height: 44, justifyContent: "center", paddingLeft: space.md },
  workspaceName: { width: 96, height: 14 },
  places: { flex: 1, paddingHorizontal: space.xs, overflow: "hidden" },
  // A section's name: 16 points above it, a 26-point line, 2 below (Sidebar.tsx `section`).
  sectionName: { width: 56, height: 10, marginTop: space.lg, marginBottom: space.sm, marginLeft: space.xs },
  foot: { padding: space.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },

  // NewChat.tsx: the question, then the message box.
  pane: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", paddingHorizontal: space.side, paddingBottom: space.xxl * 2, overflow: "hidden" },
  column: { width: "100%", maxWidth: 728, alignItems: "center", gap: space.lg },
  title: { width: 320, height: 28, maxWidth: "80%", borderRadius: radius.sm, backgroundColor: colors.line },
  box: { width: "100%", height: 94, borderRadius: radius.lg + 4, borderWidth: 1, borderColor: colors.line },
}));
