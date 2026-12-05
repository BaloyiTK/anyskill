import React from "react";
import { StyleSheet, View } from "react-native";

type ContentLoaderProps = {
  rows?: number;
  variant?: "page" | "section" | "compact";
};

export function ContentLoader({ rows = 3, variant = "section" }: ContentLoaderProps) {
  return (
    <View
      accessibilityLabel="Loading content"
      accessibilityRole="progressbar"
      style={[styles.root, variant === "page" && styles.page, variant === "compact" && styles.compact]}
    >
      {variant === "page" ? <View style={styles.heading} /> : null}
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={styles.row}>
          <View style={[styles.line, index === rows - 1 && styles.shortLine]} />
          {variant !== "compact" ? <View style={styles.subline} /> : null}
        </View>
      ))}
      {variant === "page" ? <View style={styles.block} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: "100%", gap: 15, paddingVertical: 12 },
  page: { flex: 1, justifyContent: "center", padding: 24, gap: 18 },
  compact: { paddingVertical: 6, gap: 8 },
  heading: { width: "62%", height: 22, borderRadius: 8, backgroundColor: "#E8EDF2", marginBottom: 4 },
  row: { gap: 8 },
  line: { width: "100%", height: 13, borderRadius: 7, backgroundColor: "#E8EDF2" },
  shortLine: { width: "68%" },
  subline: { width: "78%", height: 9, borderRadius: 5, backgroundColor: "#EEF1F4" },
  block: { height: 84, borderRadius: 14, backgroundColor: "#E8EDF2", marginTop: 6 },
});
