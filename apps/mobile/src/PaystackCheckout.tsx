import { useCallback } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from "react-native-webview";

type Props = {
  url: string;
  reference: string;
  onResult: (message: string) => void;
};

export function PaystackCheckout({ url, onResult }: Props) {
  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    onResult(event.nativeEvent.data);
  }, [onResult]);

  const handleNavigation = useCallback((navigation: WebViewNavigation) => {
    // Paystack returns to AnySkill's HTTPS callback page after checkout.
    // That page posts the verified reference through ReactNativeWebView.postMessage.
    if (navigation.url.startsWith("http://")) return false;
    return true;
  }, []);

  return (
    <View style={styles.container}>
      <WebView
        source={{ uri: url }}
        onMessage={handleMessage}
        onShouldStartLoadWithRequest={handleNavigation}
        javaScriptEnabled
        domStorageEnabled
        thirdPartyCookiesEnabled
        sharedCookiesEnabled
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color="#075B78" />
            <Text style={styles.loadingText}>Loading Paystack's secure card form…</Text>
          </View>
        )}
        setSupportMultipleWindows={false}
        allowsBackForwardNavigationGestures
        originWhitelist={["https://*"]}
        style={styles.webView}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, backgroundColor: "#FFFFFF" },
  webView: { flex: 1, backgroundColor: "#FFFFFF" },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: "#FFFFFF" },
  loadingText: { color: "#657A80", fontSize: 14, textAlign: "center" },
});
