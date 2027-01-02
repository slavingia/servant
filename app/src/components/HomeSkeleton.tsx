import { StyleSheet, View } from "react-native";
import shape from "../../launch-skeleton.json";
import { radius, space, createThemedStyles } from "../lib/theme";
import { Pulse } from "./Skeleton";

// The signed-in app's shape, drawn before its words arrive: the launch screen shows all of it
// (LaunchScreen.tsx), and Home, the sidebar and the wide Home show their part while their lists load, so each
// step from opening the app to reading it lands in the same places.
//
// The phone's shapes are data (launch-skeleton.json), measured from the top of the safe area, because the iOS
// launch screen (plugins/with-launch-skeleton.js) and the web page before its script runs (public/index.html)
// draw the same ones.

type Bar = { x: number; y: number; width: number; height: number };

export function Bars({ bars }: { bars: Bar[] }) {
  const styles = useStyles();
  return <>{bars.map((bar, i) => <View key={i} style={[styles.bar, { left: bar.x, top: bar.y, width: bar.width, height: bar.height }]} />)}</>;
}

/** The phone Home's sections and rows: each section's name, then a glyph and a name per row. */
export function HomeListBars() {
  const styles = useStyles();
  return <View style={styles.list}><Bars bars={shape.list} /></View>;
}

/** Rows of the wide layout's sidebar: a glyph and a name, or the name alone for a chat. */
export function SidebarRowBars({ count, offset = 0, glyph = true }: { count: number; offset?: number; glyph?: boolean }) {
  const styles = useStyles();
  return <>{Array.from({ length: count }, (_, i) => (
    <View key={i} style={styles.sidebarRow}>
      {glyph ? <View style={styles.sidebarGlyphBox}><View style={styles.sidebarGlyph} /></View> : null}
      <View style={[styles.line, { width: (glyph ? 64 : 110) + (((i + offset) * 38) % 84) }]} />
    </View>
  ))}</>;
}

export function SidebarRowsSkeleton({ label, count = 3, glyph = true }: { label: string; count?: number; glyph?: boolean }) {
  return <Pulse label={label}><SidebarRowBars count={count} glyph={glyph} /></Pulse>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  bar: { position: "absolute", borderRadius: radius.sm, backgroundColor: colors.line },
  list: { height: shape.listHeight },
  line: { height: 12, borderRadius: radius.sm, backgroundColor: colors.line },
  // The sidebar's own row: 32 points, a 20-point glyph box, then the name (Sidebar.tsx `item`).
  sidebarRow: { height: 32, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.xs },
  sidebarGlyphBox: { width: 20, alignItems: "center" },
  sidebarGlyph: { width: 16, height: 16, borderRadius: radius.sm, backgroundColor: colors.line },
}));
