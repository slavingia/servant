// What a screen shows while its fresh copy is still on its way, when what it has is from last time (memory or
// the device, lib/saved-copies.ts): the old content, dimmed, instead of a loading ball. Not dimmed for the
// first moment, so a quick answer never flickers; back to full strength the moment the fresh copy lands.
import { useEffect, useState } from "react";
import type { ViewStyle } from "react-native";

const AFTER_MS = 400;
export const STALE_OPACITY = 0.5;
const dim: ViewStyle = { opacity: STALE_OPACITY };

export function useStaleDim(stale: boolean): ViewStyle | null {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!stale) return;
    const timer = setTimeout(() => setOn(true), AFTER_MS);
    return () => { clearTimeout(timer); setOn(false); };
  }, [stale]);
  return stale && on ? dim : null;
}
