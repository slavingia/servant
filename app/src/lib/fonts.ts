import { Platform } from "react-native";

// The app's typeface is the system's own: San Francisco on Apple devices, Segoe UI on Windows, Roboto on Android. It is
// there before the first word is drawn, so nothing is downloaded and nothing moves. Weights come from fontWeight.
export const APP_FONT = Platform.select({
  ios: "System",
  android: "sans-serif",
  default: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
});
