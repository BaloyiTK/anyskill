import { ActivityIndicator, View } from "react-native";
import { WebView } from "react-native-webview";

type Props = {
  url: string;
  onResult: (message: string) => void;
};

export function PaystackCheckout({ url, onResult }: Props) {
  const apiOrigin = (() => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" ? parsed.origin : null;
    } catch {
      return null;
    }
  })();
  return (
    <WebView
      source={{ uri: url }}
      style={{ flex: 1, backgroundColor: "#FFFFFF" }}
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      startInLoadingState
      originWhitelist={["https://*"]}
      onShouldStartLoadWithRequest={(request) => {
        try {
          const target = new URL(request.url);
          return target.protocol === "https:" && (
            target.hostname === "checkout.paystack.com"
            || target.origin === apiOrigin
            || target.hostname.endsWith(".paystack.com")
          );
        } catch {
          return request.url === "about:blank";
        }
      }}
      onMessage={(event) => onResult(event.nativeEvent.data)}
      renderLoading={() => (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" }}>
          <ActivityIndicator size="large" color="#075B78" />
        </View>
      )}
    />
  );
}
