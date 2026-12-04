import { FontDisplay, useFonts } from "expo-font";
import { APP_FONT_FACES, APP_FONT_FAMILY } from "./fonts";

// A browser and the Mac app have no embedded fonts: load Allo's faces. Until they arrive text is drawn in the
// fallback APP_FONT names after Allo, which takes the same room.
export function useAppFonts() {
  useFonts([{ fontFamily: APP_FONT_FAMILY, fontDefinitions: APP_FONT_FACES.map(face => ({ ...face, display: FontDisplay.SWAP })) }]);
}
