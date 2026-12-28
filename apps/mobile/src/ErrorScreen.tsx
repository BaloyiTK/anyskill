import React from "react";
import { Text } from "./Typography";
import { ActivityIndicator, Pressable, StatusBar, StyleSheet, View } from "react-native";

export type ErrorScreenVariant =
  | "offline"
  | "connection"
  | "timeout"
  | "server"
  | "session"
  | "not-found"
  | "unexpected";

type ErrorScreenProps = {
  variant: ErrorScreenVariant;
  onRetry?: () => void;
  retrying?: boolean;
  onSecondaryAction?: () => void;
  secondaryActionLabel?: string;
  referenceId?: string | null;
};

const CONTENT: Record<ErrorScreenVariant, {
  symbol: string;
  eyebrow: string;
  title: string;
  description: string;
  action: string;
}> = {
  offline: {
    symbol: "×",
    eyebrow: "CONNECTION LOST",
    title: "You're offline",
    description: "Check your internet connection. AnySkill will reconnect when you're back online.",
    action: "Try again",
  },
  connection: {
    symbol: "!",
    eyebrow: "CONNECTION PROBLEM",
    title: "Can't connect to AnySkill",
    description: "We couldn't reach the AnySkill service. Check your connection and try again.",
    action: "Retry connection",
  },
  timeout: {
    symbol: "…",
    eyebrow: "REQUEST TIMED OUT",
    title: "That took too long",
    description: "AnySkill didn't respond in time. Check your connection before trying again.",
    action: "Try again",
  },
  server: {
    symbol: "!",
    eyebrow: "SERVICE INTERRUPTION",
    title: "AnySkill is temporarily unavailable",
    description: "We're having trouble completing this operation. Please try again shortly.",
    action: "Try again",
  },
  session: {
    symbol: "↗",
    eyebrow: "SIGN-IN REQUIRED",
    title: "Your session has expired",
    description: "Sign in again to continue using AnySkill.",
    action: "Sign in again",
  },
  "not-found": {
    symbol: "?",
    eyebrow: "CONTENT UNAVAILABLE",
    title: "We couldn't find that",
    description: "This information may have changed or is no longer available.",
    action: "Reload",
  },
  unexpected: {
    symbol: "!",
    eyebrow: "UNEXPECTED ERROR",
    title: "Something went wrong",
    description: "This screen couldn't be displayed. You can try loading it again.",
    action: "Reload screen",
  },
};

export function ErrorScreen({
  variant,
  onRetry,
  retrying = false,
  onSecondaryAction,
  secondaryActionLabel,
  referenceId,
}: ErrorScreenProps) {
  const content = CONTENT[variant];

  return (
    <View style={styles.root} accessibilityRole="alert">
      <StatusBar barStyle="dark-content" />
      <View style={styles.content}>
        <View style={styles.brandMark}>
          <Text style={styles.brandMarkText}>A</Text>
        </View>

        <View style={styles.illustration} accessibilityElementsHidden>
          <View style={styles.illustrationRing}>
            <Text style={styles.illustrationSymbol}>{content.symbol}</Text>
          </View>
          <View style={styles.illustrationDot} />
        </View>

        <Text style={styles.eyebrow}>{content.eyebrow}</Text>
        <Text accessibilityRole="header" style={styles.title}>{content.title}</Text>
        <Text style={styles.description}>{content.description}</Text>

        <View style={styles.statusPanel}>
          <View style={styles.statusIndicator} />
          <View style={styles.statusCopy}>
            <Text style={styles.statusTitle}>
              {variant === "offline" ? "Internet connection unavailable" :
                variant === "connection" ? "AnySkill service unreachable" :
                  variant === "timeout" ? "No response received" :
                    variant === "server" ? "Service is experiencing problems" :
                      variant === "session" ? "Authentication required" :
                        variant === "not-found" ? "Information unavailable" :
                          "Screen recovery available"}
            </Text>
            <Text style={styles.statusDescription}>
              {variant === "offline" || variant === "connection"
                ? "Your current screen will be restored after reconnection."
                : "Your information is preserved where possible."}
            </Text>
          </View>
        </View>

        {referenceId ? (
          <Text style={styles.reference}>Reference: {referenceId}</Text>
        ) : null}

        {onRetry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={content.action}
            accessibilityHint="Attempts to restore the AnySkill screen"
            accessibilityState={{ disabled: retrying }}
            disabled={retrying}
            onPress={onRetry}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.primaryPressed, retrying && styles.disabled]}
          >
            {retrying ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{content.action}</Text>}
          </Pressable>
        ) : null}

        {onSecondaryAction && secondaryActionLabel ? (
          <Pressable accessibilityRole="button" accessibilityLabel={secondaryActionLabel} onPress={onSecondaryAction} style={styles.secondaryButton}>
            <Text style={styles.secondaryText}>{secondaryActionLabel}</Text>
          </Pressable>
        ) : null}
      </View>

      <Text style={styles.footer}>ANY SKILL. ONE MARKETPLACE.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: "100%",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 26,
    paddingTop: 22,
    paddingBottom: 22,
  },
  content: {
    width: "100%",
    maxWidth: 440,
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  brandMark: {
    width: 42,
    height: 42,
    borderWidth: 2,
    borderColor: "#207E52",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    marginBottom: 34,
  },
  brandMarkText: { color: "#207E52", fontSize: 23, fontWeight: "900" },
  illustration: {
    width: 132,
    height: 132,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 30,
  },
  illustrationRing: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 1,
    borderColor: "#E5ECE8",
    backgroundColor: "#F5F8F6",
    alignItems: "center",
    justifyContent: "center",
  },
  illustrationSymbol: { color: "#207E52", fontSize: 54, lineHeight: 64, fontWeight: "500" },
  illustrationDot: {
    position: "absolute",
    right: 8,
    bottom: 8,
    width: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: "#C84A45",
    borderWidth: 3,
    borderColor: "#FFFFFF",
  },
  eyebrow: { color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1.7, textAlign: "center" },
  title: { color: "#191F1C", fontSize: 27, lineHeight: 34, fontWeight: "900", textAlign: "center", marginTop: 12 },
  description: { color: "#59645E", fontSize: 14, lineHeight: 22, textAlign: "center", marginTop: 10, maxWidth: 340 },
  statusPanel: {
    width: "100%",
    flexDirection: "row",
    alignItems: "flex-start",
    borderWidth: 1,
    borderColor: "#DDE5DF",
    backgroundColor: "#F8FAF9",
    padding: 15,
    marginTop: 28,
    gap: 11,
  },
  statusIndicator: { width: 9, height: 9, borderRadius: 5, backgroundColor: "#C84A45", marginTop: 4 },
  statusCopy: { flex: 1, gap: 4 },
  statusTitle: { color: "#24352D", fontSize: 12, fontWeight: "800" },
  statusDescription: { color: "#59645E", fontSize: 11, lineHeight: 17 },
  reference: { color: "#59645E", fontSize: 10, marginTop: 14 },
  primaryButton: {
    width: "100%",
    minHeight: 52,
    backgroundColor: "#207E52",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 28,
    paddingHorizontal: 18,
  },
  primaryPressed: { backgroundColor: "#125441" },
  disabled: { opacity: 0.65 },
  primaryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "900" },
  secondaryButton: { minHeight: 48, justifyContent: "center", paddingHorizontal: 18, marginTop: 8 },
  secondaryText: { color: "#207E52", fontSize: 13, fontWeight: "800" },
  footer: { color: "#94A199", fontSize: 9, fontWeight: "800", letterSpacing: 1.5, marginTop: 20 },
});
