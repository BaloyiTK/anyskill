import { ActivityIndicator, View } from "react-native";
import { WebView } from "react-native-webview";

type Props = {
  url: string;
  onResult: (message: string) => void;
};

export function PayFastCheckout({ url, onResult }: Props) {
  return (
    <WebView
      source={{ uri: url }}
      style={{ flex: 1, backgroundColor: "#FFFFFF" }}
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      startInLoadingState
      originWhitelist={["https://*", "about:blank"]}
      onShouldStartLoadWithRequest={(request) => request.url === "about:blank" || /^https:\/\//i.test(request.url)}
      onMessage={(event) => onResult(event.nativeEvent.data)}
      renderLoading={() => (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" }}>
          <ActivityIndicator size="large" color="#075B78" />
        </View>
      )}
    />
  );
}
