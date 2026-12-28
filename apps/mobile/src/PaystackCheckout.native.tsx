import { useCallback, useState, type ComponentProps } from "react";
import { Text } from "./Typography";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

type WebViewErrorEvent = Parameters<NonNullable<ComponentProps<typeof WebView>["onError"]>>[0];
type WebViewHttpErrorEvent = Parameters<NonNullable<ComponentProps<typeof WebView>["onHttpError"]>>[0];

type Props = {
  url: string;
  accessCode?: string;
  publicKey?: string;
  reference?: string;
  onResult: (message: string) => void;
};

export function PaystackCheckout({ url, onResult }: Props) {
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [loading, setLoading] = useState(true);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    onResult(event.nativeEvent.data);
  }, [onResult]);

  const handleNavigation = useCallback((navigation: { url: string }) => {
    try {
      const target = new URL(navigation.url);
      // Paystack can redirect to an issuer's 3-D Secure page during
      // authentication. Keep the entire embedded payment journey HTTPS-only.
      return target.protocol === "https:" && !target.username && !target.password;
    } catch {
      return navigation.url === "about:blank";
    }
  }, []);

  const handleError = useCallback((event: WebViewErrorEvent) => {
    const { description, code } = event.nativeEvent;
    setLoading(false);
    setLoadError(`Paystack could not load (${code}): ${description || "Unknown WebView error"}`);
  }, []);

  const handleHttpError = useCallback((event: WebViewHttpErrorEvent) => {
    const { statusCode, description, url: failedUrl } = event.nativeEvent;
    setLoading(false);
    setLoadError(`Paystack returned HTTP ${statusCode} (${description || "request failed"}). Please retry. [${failedUrl}]`);
  }, []);

  const retry = () => {
    setLoadError("");
    setLoading(true);
    setRetryKey((current) => current + 1);
  };

  return (
    <View style={styles.container}>
      {loadError ? (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
          <Text style={styles.errorTitle}>Secure card form unavailable</Text>
          <Text style={styles.errorText}>{loadError}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Retry loading secure card form" onPress={retry} style={styles.retryButton}>
            <Text style={styles.retryText}>Retry loading Paystack</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <WebView
            key={retryKey}
            source={{ uri: url }}
            style={styles.webView}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            startInLoadingState
            originWhitelist={["https://*"]}
            onShouldStartLoadWithRequest={handleNavigation}
            onMessage={handleMessage}
            onLoadStart={() => { setLoading(true); setLoadError(""); }}
            onLoadEnd={() => setLoading(false)}
            onError={handleError}
            onHttpError={handleHttpError}
            setSupportMultipleWindows={false}
            allowsBackForwardNavigationGestures
            renderLoading={() => (
              <View style={styles.loading}>
                <ActivityIndicator size="large" color="#207E52" />
                <Text style={styles.loadingText}>Loading Paystack's secure card form…</Text>
              </View>
            )}
          />
          {loading ? (
            <View pointerEvents="none" style={styles.loadingOverlay}>
              <ActivityIndicator size="large" color="#207E52" />
              <Text style={styles.loadingText}>Loading Paystack's secure card form…</Text>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, backgroundColor: "#FFFFFF" },
  webView: { flex: 1, backgroundColor: "#FFFFFF" },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: "#FFFFFF" },
  loadingOverlay: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: "#FFFFFF" },
  loadingText: { color: "#59645E", fontSize: 14, textAlign: "center" },
  error: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12, backgroundColor: "#FFFFFF" },
  errorTitle: { color: "#191F1C", fontSize: 17, fontWeight: "800", textAlign: "center" },
  errorText: { color: "#A12D2D", fontSize: 12, lineHeight: 18, textAlign: "center" },
  retryButton: { minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: "#207E52", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  retryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
});
