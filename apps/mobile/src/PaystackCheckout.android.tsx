import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import PaystackPaymentSheet from "../modules/paystack-payment-sheet/src/PaystackPaymentSheet";

type Props = {
  url: string;
  reference: string;
  accessCode: string;
  publicKey: string;
  onResult: (message: string) => void;
};

export function PaystackCheckout({ accessCode, publicKey, onResult }: Props) {
  const onResultRef = useRef(onResult);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");

  onResultRef.current = onResult;

  useEffect(() => {
    let active = true;
    setError("");

    PaystackPaymentSheet.present(publicKey, accessCode)
      .then((result) => {
        if (!active) return;

        if (result.status === "completed" || (result.status === "failed" && result.reference)) {
          onResultRef.current(JSON.stringify({
            type: "PAYSTACK_CHECKOUT_RETURN",
            reference: result.reference,
          }));
          return;
        }

        if (result.status === "cancelled") {
          onResultRef.current(JSON.stringify({ type: "PAYSTACK_CHECKOUT_CANCELLED" }));
          return;
        }

        const message = result.message || "Paystack could not complete the card payment.";
        setError(message);
        onResultRef.current(JSON.stringify({ type: "PAYSTACK_CHECKOUT_ERROR", message }));
      })
      .catch((reason: unknown) => {
        if (!active) return;
        const message = reason instanceof Error ? reason.message : "Paystack could not open the secure card form.";
        setError(message);
        onResultRef.current(JSON.stringify({ type: "PAYSTACK_CHECKOUT_ERROR", message }));
      });

    return () => {
      active = false;
    };
  }, [accessCode, publicKey, attempt]);

  return (
    <View style={styles.container}>
      {error ? (
        <>
          <Text style={styles.title}>Secure card form unavailable</Text>
          <Text style={styles.error}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => setAttempt((value) => value + 1)} style={styles.retryButton}>
            <Text style={styles.retryText}>Retry card form</Text>
          </Pressable>
        </>
      ) : (
        <>
          <ActivityIndicator size="large" color="#075B78" />
          <Text style={styles.message}>Opening Paystack's secure card form…</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 220, alignItems: "center", justifyContent: "center", padding: 24, gap: 12, backgroundColor: "#FFFFFF" },
  title: { color: "#12313A", fontSize: 16, fontWeight: "800", textAlign: "center" },
  message: { color: "#657A80", fontSize: 14, textAlign: "center" },
  error: { color: "#A12D2D", fontSize: 13, lineHeight: 19, textAlign: "center" },
  retryButton: { backgroundColor: "#075B78", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  retryText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
});
