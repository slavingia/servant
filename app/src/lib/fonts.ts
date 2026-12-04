// Allo (https://allo.joshpuckett.me) is the app's typeface, under the SIL Open Font License (assets/fonts/OFL.txt).
// A phone build embeds these faces with the expo-font plugin in app.json; a browser and the Mac app load them
// with useAppFonts. Text picks a face with fontWeight and fontStyle, so every role keeps its weight.
import { Platform } from "react-native";

/** The family Allo's faces are registered under. */
export const APP_FONT_FAMILY = "Allo";

// What text names as its font. A browser and the Mac app draw text before Allo's files have arrived. Until they do
// it is drawn in "Allo fallback" (public/index.html: Arial fitted to the room Allo takes, so lines break where they
// will and nothing moves when Allo takes over), or the system's sans where there is no Arial. Named alone, "Allo"
// left a browser to its default font, a serif, and the whole page moved when the real faces arrived.
export const APP_FONT = Platform.OS === "web" ? `${APP_FONT_FAMILY}, "Allo fallback", system-ui, sans-serif` : APP_FONT_FAMILY;

export const APP_FONT_FACES = [
  { path: require("../../assets/fonts/Allo-Regular.otf"), weight: 400 },
  { path: require("../../assets/fonts/Allo-Oblique.otf"), weight: 400, style: "italic" },
  { path: require("../../assets/fonts/Allo-Medium.otf"), weight: 500 },
  { path: require("../../assets/fonts/Allo-MediumOblique.otf"), weight: 500, style: "italic" },
  { path: require("../../assets/fonts/Allo-SemiBold.otf"), weight: 600 },
  { path: require("../../assets/fonts/Allo-SemiBoldOblique.otf"), weight: 600, style: "italic" },
  { path: require("../../assets/fonts/Allo-Bold.otf"), weight: 700 },
  { path: require("../../assets/fonts/Allo-BoldOblique.otf"), weight: 700, style: "italic" },
] as const;
