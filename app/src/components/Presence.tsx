import { useEffect, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { type PresenceDotState } from "../lib/message-status";
import { useTheme } from "../lib/theme";

export function useStatusNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * The badge on an avatar's corner (message-status.ts presenceDot): a green dot for someone available, and nothing for
 * anyone else unless `offColor` asks for a grey dot. `ring` is the colour behind the avatar.
 */
export function PresenceDot({ status, size = 8, ring, offColor, style }: {
  status: PresenceDotState; size?: number; ring: string; offColor?: string; style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  if (status === "off" && !offColor) return null;
  return <View testID={status === "online" ? "presence-online" : "presence-off"}
    style={[{ position: "absolute", right: -2, bottom: -2, width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: ring, backgroundColor: status === "online" ? colors.green : offColor }, style]} />;
}
