import { Linking, Pressable, Text, View } from "react-native";

type Props = {
  url: string;
  reference: string;
  onResult: (message: string) => void;
};

export function PaystackCheckout({ url }: Props) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}>
      <Text style={{ color: "#12313A", textAlign: "center" }}>Continue to Paystack's secure card page.</Text>
      <Pressable onPress={() => { void Linking.openURL(url); }} style={{ backgroundColor: "#075B78", padding: 14, borderRadius: 10 }}>
        <Text style={{ color: "#FFFFFF", fontWeight: "700" }}>Open secure Paystack checkout</Text>
      </Pressable>
    </View>
  );
}
