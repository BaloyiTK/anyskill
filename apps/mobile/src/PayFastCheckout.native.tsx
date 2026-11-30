import { ActivityIndicator, View } from "react-native";
import { WebView } from "react-native-webview";

type Props = {
  url: string;
  onResult: (message: string) => void;
};

export function PayFastCheckout({ url, onResult }: Props) {
  const apiOrigin = (() => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || (__DEV__ && parsed.protocol === "http:")
        ? parsed.origin
        : null;
    } catch {
      return null;
    }
  })();
  const trustedOrigins = new Set([
    ...(apiOrigin ? [apiOrigin] : []),
    "https://sandbox.payfast.co.za",
  ]);
  const isTrustedNavigation = (target: string) => {
    if (target === "about:blank") return true;
    try {
      const parsed = new URL(target);
      const secureOrigin = parsed.protocol === "https:"
        || (__DEV__ && parsed.protocol === "http:" && parsed.origin === apiOrigin);
      return secureOrigin && trustedOrigins.has(parsed.origin);
    } catch {
      return false;
    }
  };
  return (
    <WebView
      source={{ uri: url }}
      style={{ flex: 1, backgroundColor: "#FFFFFF" }}
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      startInLoadingState
      originWhitelist={[...trustedOrigins, "about:blank"]}
      onShouldStartLoadWithRequest={(request) => isTrustedNavigation(request.url)}
      onMessage={(event) => onResult(event.nativeEvent.data)}
      renderLoading={() => (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" }}>
          <ActivityIndicator size="large" color="#075B78" />
        </View>
      )}
    />
  );
}
