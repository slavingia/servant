import { StyleSheet } from "react-native";
import { router, useGlobalSearchParams, usePathname, type Href } from "expo-router";
import { useWideLayout } from "../lib/layout";
import { space, createThemedStyles, useTheme } from "../lib/theme";
import { IconButton } from "./Button";
import { LANDING } from "../lib/landing";

// Where Back lands when there's no history, e.g. after a reload or a deep link.
function parentOf(pathname: string, params: { id?: string }): Href {
  if (pathname === "/files" && params.id) return { pathname: "/chat/[id]", params: { id: params.id } };
  if (pathname === "/invite") return "/members";
  if (pathname === "/notifications" || pathname === "/usage" || pathname === "/entitlements" || pathname === "/connections" || pathname === "/access-tokens") return "/you";
  return LANDING;
}

export const goBack = (pathname: string, params: { id?: string }) => router.canGoBack() ? router.back() : router.replace(parentOf(pathname, params));

/** Top-left Back: on a wide window for pages below a sidebar destination, on a phone for every page but the first. */
export function WideBack() {
  const styles = useStyles();
  const { colors } = useTheme();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ id?: string }>();
  const wide = useWideLayout();
  // A chevron alone, like the phone header: the word was redundant.
  return <IconButton icon="back" label="Back" size={22} color={wide ? colors.blue : colors.ink} onPress={() => goBack(pathname, params)} style={styles.button} />;
}

const useStyles = createThemedStyles(() => StyleSheet.create({
  button: { marginLeft: space.xs },
}));
