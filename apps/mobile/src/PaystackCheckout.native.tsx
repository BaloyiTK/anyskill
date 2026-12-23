import { ActivityIndicator, View } from "react-native";
import { WebView } from "react-native-webview";

type Props = {
  url: string;
  accessCode?: string;
  publicKey?: string;
  reference?: string;
  onResult: (message: string) => void;
};

export function PaystackCheckout({ url, onResult }: Props) {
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
          // Paystack can redirect to an issuer's 3-D Secure page during
          // authentication. Keep the entire embedded payment journey HTTPS-only.
          return target.protocol === "https:" && !target.username && !target.password;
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
