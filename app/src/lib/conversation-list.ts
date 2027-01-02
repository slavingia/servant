import { Platform } from "react-native";

// A conversation's messages are drawn by one of two lists.
//
// In a browser and the Mac app: a recycling list (FlashList) in reading order, oldest first, which starts at the
// newest message and loads older ones when the top comes near. Measured on a 2,000-message conversation it does a
// fraction of the work of the list it replaced (docs/performance.md). It builds its first screen in several
// passes, so a chat fades in once that screen has settled.
//
// On a phone: still React Native's own list, turned upside down so the newest message is first. The recycling
// list has not been run on a phone yet; change this one line once it has.
export const RECYCLING_CONVERSATION_LIST = Platform.OS === "web";

/** The messages in the order the list draws them, given them newest first. */
export const listOrder = <T,>(newestFirst: readonly T[], recycling: boolean): readonly T[] => recycling ? [...newestFirst].reverse() : newestFirst;
