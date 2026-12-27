import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, StyleSheet, View, type ViewStyle } from "react-native";

type ContentLoaderProps = {
  rows?: number;
  variant?: "page" | "section" | "compact";
  label?: string;
};

type SkeletonBlockProps = {
  width: ViewStyle["width"];
  height: number;
  radius?: number;
};

function useSkeletonOpacity() {
  const opacity = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 750, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.55, duration: 750, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [opacity]);

  return opacity;
}

export function SkeletonBlock({ width, height, radius = 7 }: SkeletonBlockProps) {
  const opacity = useSkeletonOpacity();
  return (
    <Animated.View
      accessible={false}
      style={[styles.blockBase, { width, height, borderRadius: radius, opacity }]}
    />
  );
}

export function ContentLoader({
  rows = 3,
  variant = "section",
  label = "Loading content",
}: ContentLoaderProps) {
  const opacity = useSkeletonOpacity();
  const safeRows = Math.max(1, Math.min(8, Math.floor(rows) || 1));

  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      accessibilityLiveRegion="polite"
      style={[
        styles.root,
        variant === "page" && styles.page,
        variant === "compact" && styles.compact,
      ]}
    >
      {variant === "page" ? (
        <Animated.View style={[styles.heading, { opacity }]} />
      ) : null}
      {Array.from({ length: safeRows }, (_, index) => (
        <View key={index} style={styles.row}>
          <Animated.View
            style={[
              styles.line,
              index === safeRows - 1 && styles.shortLine,
              { opacity },
            ]}
          />
          {variant !== "compact" ? (
            <Animated.View style={[styles.subline, { opacity }]} />
          ) : null}
        </View>
      ))}
      {variant === "page" ? (
        <Animated.View style={[styles.largeBlock, { opacity }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: "100%", gap: 15, paddingVertical: 12 },
  page: { flex: 1, justifyContent: "center", padding: 24, gap: 18 },
  compact: { paddingVertical: 6, gap: 8 },
  blockBase: { backgroundColor: "#E8EDF2" },
  heading: { width: "62%", height: 22, borderRadius: 8, backgroundColor: "#E8EDF2", marginBottom: 4 },
  row: { gap: 8 },
  line: { width: "100%", height: 13, borderRadius: 7, backgroundColor: "#E8EDF2" },
  shortLine: { width: "68%" },
  subline: { width: "78%", height: 9, borderRadius: 5, backgroundColor: "#EEF1F4" },
  largeBlock: { height: 84, borderRadius: 14, backgroundColor: "#E8EDF2", marginTop: 6 },
});
