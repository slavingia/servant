import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Platform, useColorScheme, type TextStyle } from "react-native";
import * as SystemUI from "expo-system-ui";
import { APP_FONT } from "./fonts";
import { isTouchBrowser, typedSize } from "./typed-text";
import { createAvatarTones, createColors, normalizeTheme, resolveColorScheme, type ColorScheme, type ThemeColors } from "./theme-colors";

export type { ColorScheme, ThemeColors } from "./theme-colors";
export { APP_ICON_COLOR, onBrandScrollbar, onBrandTint } from "./theme-colors";

// Shared type, space and shape stay constant across appearances.
// `stack` is the gap between things stacked one above another on a page.
export const space = { xxs: 4, xs: 8, sm: 12, md: 16, side: 16, stack: 20, lg: 24, xl: 32, xxl: 48 };
export const radius = { sm: 6, md: 10, lg: 12, xl: 24, pill: 999 };

// A link is always underlined in a browser and the Mac app, where the pointer gives no other sign of one.
// Spread it into any text style that is a link: `link: { ...typography.label, color: colors.blue, ...linkUnderline }`.
export const linkUnderline: TextStyle = Platform.OS === "web" ? { textDecorationLine: "underline" } : {};

// What a small control looks like while a finger or the pointer is down on it: every control answers a press the
// moment it lands. A row fills with `colors.surface` instead; the Button has its own look (Button.tsx).
export const pressedDim = { opacity: 0.7 } as const;

// `typed` is text someone types: the body, but never under 16 in a phone's browser, which would zoom into the field
// (typed-text.ts).
const TOUCH_BROWSER = isTouchBrowser(Platform.OS, typeof window === "undefined" || !window.matchMedia ? undefined : query => window.matchMedia(query));

export const typography = {
  display: { fontFamily: APP_FONT, fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: -0.5 },
  title: { fontFamily: APP_FONT, fontSize: 22, lineHeight: 28, fontWeight: "700", letterSpacing: -0.3 },
  heading: { fontFamily: APP_FONT, fontSize: 18, lineHeight: 24, fontWeight: "700", letterSpacing: -0.15 },
  workspace: { fontFamily: APP_FONT, fontSize: 20, lineHeight: 26, fontWeight: "700", letterSpacing: -0.2 },
  body: { fontFamily: APP_FONT, fontSize: 15, lineHeight: 22, fontWeight: "400" },
  bodyStrong: { fontFamily: APP_FONT, fontSize: 15, lineHeight: 22, fontWeight: "600" },
  typed: { fontFamily: APP_FONT, fontSize: typedSize(15, TOUCH_BROWSER), lineHeight: 22, fontWeight: "400" },
  label: { fontFamily: APP_FONT, fontSize: 13, lineHeight: 18, fontWeight: "600" },
  caption: { fontFamily: APP_FONT, fontSize: 13, lineHeight: 18, fontWeight: "400" },
  captionStrong: { fontFamily: APP_FONT, fontSize: 13, lineHeight: 18, fontWeight: "600" },
  meta: { fontFamily: APP_FONT, fontSize: 12, lineHeight: 16, fontWeight: "400" },
} satisfies Record<string, TextStyle>;

/** A screen header's title: the heading role in the wide layout, bodyStrong on a phone. A header takes a size and a weight, not a line height. */
export const headerTitleType = (wide: boolean) => {
  const role = wide ? typography.heading : typography.bodyStrong;
  return { fontFamily: role.fontFamily, fontSize: role.fontSize, fontWeight: role.fontWeight };
};

/** A name in a list reads from the left, beside its avatar, whatever script it is written in. A name in Arabic or
 *  Hebrew otherwise makes its own line right-to-left: in a browser it sat against the far edge of the row, a
 *  window's width from its avatar. Its letters still run right to left; a message's own text is left as written. */
export const nameDirection = { writingDirection: "ltr" } as const;

/** A browser and the Mac app draw the stack's header themselves, and give its title the width of the screen less
 *  52 points for whatever is on the right. Two links ("Files", "Details") are wider than that, so a long channel
 *  name ran under them. With this the links keep their width and the title takes what is left, ending in an
 *  ellipsis; Details has the whole name. A phone's header is the system's, which already does this. */
export const webHeaderLayout = { headerTitleContainerStyle: { flexShrink: 1 }, headerRightContainerStyle: { flexBasis: "auto", flexShrink: 0 } } as const;

/** React Navigation's own text (a header's back label, the web stack's titles) in the app's typeface. */
export const navigationFonts = {
  regular: { fontFamily: APP_FONT, fontWeight: "400" },
  medium: { fontFamily: APP_FONT, fontWeight: "500" },
  bold: { fontFamily: APP_FONT, fontWeight: "600" },
  heavy: { fontFamily: APP_FONT, fontWeight: "700" },
} as const;

function createControls(colors: ThemeColors) {
  return {
    input: {
      ...typography.typed,
      minHeight: 48,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radius.md,
      backgroundColor: colors.background,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      color: colors.ink,
    },
    inputMultiline: { minHeight: 120, textAlignVertical: "top" },
    inputFocused: { borderColor: colors.blue },
  } satisfies Record<string, TextStyle>;
}

export type Theme = {
  scheme: ColorScheme;
  colors: ThemeColors;
  controls: ReturnType<typeof createControls>;
  avatarTones: ReturnType<typeof createAvatarTones>;
};

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children, primaryColor }: { children: ReactNode; primaryColor?: unknown }) {
  const scheme = resolveColorScheme(useColorScheme());
  const seed = normalizeTheme({ primaryColor }).primaryColor;
  const theme = useMemo<Theme>(() => {
    const colors = createColors(scheme, seed);
    return { scheme, colors, controls: createControls(colors), avatarTones: createAvatarTones(scheme, colors) };
  }, [scheme, seed]);
  useEffect(() => {
    // Match the native root behind screens and the browser's built-in controls.
    void SystemUI.setBackgroundColorAsync(theme.colors.background).catch(() => undefined);
    if (Platform.OS === "web" && typeof document !== "undefined") {
      document.documentElement.style.colorScheme = scheme;
      document.documentElement.style.backgroundColor = theme.colors.background;
    }
  }, [scheme, theme]);

  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("useTheme must be used within ThemeProvider");
  return theme;
}

/** Build a style hook once per module; reuse each palette's immutable styles. */
export function createThemedStyles<T>(create: (theme: Theme) => T) {
  // A scheme alone is not a palette: switching servers can change its accent.
  const cache = new WeakMap<Theme, T>();
  return function useThemedStyles(): T {
    const theme = useTheme();
    if (!cache.has(theme)) cache.set(theme, create(theme));
    return cache.get(theme)!;
  };
}
