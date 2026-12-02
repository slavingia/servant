import { useEffect, useRef } from "react";
import { View } from "react-native";
import { GestureDetector, GestureStateManager, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { clampScale, doubleTapZoom, FIT, isZoomed, panZoom, pinchZoom, type Point, type Zoom } from "../lib/zoom-gesture";

// Android has no zooming scroll view (iOS's ScrollView has one), so pinch, drag and double tap are worked out
// here, by Gesture Handler on the interface thread. Not by a PanResponder: the gallery's pager is a native
// horizontal scroll view, and on Android it takes a two-finger spread for itself (it is a sideways move) before
// anything in the app's script can claim it, so the picture never zoomed. For the same reason the pinch takes
// the touch the moment a second finger lands, not after the fingers have moved: a gesture that is already
// active is not taken away by the pager. Fit is the resting state: at fit, one finger is left to the gallery
// for paging and pulling down to close. The browser's copy is ZoomableImage.web.tsx.
export function ZoomableImage({ uri, label, width, height, active, onZoomChange, onError }: {
  uri: string; label: string; width: number; height: number; active: boolean;
  onZoomChange: (zoomed: boolean) => void; onError: () => void;
}) {
  const scale = useSharedValue(FIT.scale), x = useSharedValue(FIT.x), y = useSharedValue(FIT.y);
  const zoomed = useSharedValue(false);
  const frame = useSharedValue({ width, height });
  // Where a pinch or drag started: the zoom then, the point under the fingers and the pinch's own scale.
  const start = useSharedValue<{ zoom: Zoom; focal: Point; scale: number } | null>(null);
  const latest = useRef({ active, onZoomChange });
  useEffect(() => { latest.current = { active, onZoomChange }; });
  useEffect(() => { frame.set({ width, height }); }, [frame, width, height]);
  const report = (now: boolean) => { if (latest.current.active) latest.current.onZoomChange(now); };

  const current = (): Zoom => { "worklet"; return { scale: scale.get(), x: x.get(), y: y.get() }; };
  const centred = (px: number, py: number): Point => { "worklet"; const f = frame.get(); return { x: px - f.width / 2, y: py - f.height / 2 }; };
  const apply = (next: Zoom) => {
    "worklet";
    scale.set(next.scale); x.set(next.x); y.set(next.y);
    const now = isZoomed(next.scale);
    if (now !== zoomed.get()) { zoomed.set(now); runOnJS(report)(now); }
  };
  const settle = () => { "worklet"; start.set(null); const z = current(); apply(z.scale < 1.05 ? FIT : { ...z, scale: clampScale(z.scale) }); };

  const pinch = usePinchGesture({
    // Android begins a pinch only once a second finger is down. Take the touch then, before the fingers move.
    onBegin: e => { "worklet"; GestureStateManager.activate(e.handlerTag); },
    onUpdate: e => {
      "worklet";
      const f = frame.get();
      const from = start.get();
      // The first update after the second finger lands is the starting point.
      if (!from) { start.set({ zoom: current(), focal: centred(e.focalX, e.focalY), scale: e.scale || 1 }); return; }
      apply(pinchZoom(from.zoom, { mid: from.focal, gap: from.scale }, { mid: centred(e.focalX, e.focalY), gap: e.scale }, f.width, f.height));
    },
    onFinalize: settle,
  });
  // One finger moves the picture only once it is zoomed; at fit the drag belongs to the gallery.
  const pan = usePanGesture({
    enabled: zoomed,
    maxPointers: 1,
    onActivate: () => { "worklet"; start.set({ zoom: current(), focal: { x: 0, y: 0 }, scale: 1 }); },
    onUpdate: e => {
      "worklet";
      const from = start.get(), f = frame.get();
      if (from) apply(panZoom(from.zoom, e.translationX, e.translationY, f.width, f.height));
    },
    onFinalize: () => { "worklet"; start.set(null); },
  });
  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: e => { "worklet"; const f = frame.get(); apply(doubleTapZoom(current(), centred(e.x, e.y), f.width, f.height)); },
  });
  // All three at once. An exclusive group would make the pinch wait for the double tap to fail, and a pinch that
  // is still waiting is cancelled when the pager takes the touch.
  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }] }));

  return <GestureDetector gesture={gesture}>
    <View collapsable={false} style={{ width, height, overflow: "hidden" }}>
      <Animated.Image source={{ uri }} resizeMode="contain" accessibilityLabel={label} onError={onError} style={[{ width, height }, moved]} />
    </View>
  </GestureDetector>;
}
