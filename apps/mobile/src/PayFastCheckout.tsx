import { Text, View } from "react-native";

type Props = {
  url: string;
  onResult: (message: string) => void;
};

export function PayFastCheckout(_: Props) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 28, backgroundColor: "#FFFFFF" }}>
      <Text style={{ color: "#12313A", fontSize: 16, fontWeight: "800", textAlign: "center" }}>Secure card registration is available in the AnySkill mobile app.</Text>
      <Text style={{ color: "#657A80", fontSize: 13, lineHeight: 20, textAlign: "center", marginTop: 10 }}>For your security, AnySkill does not open card registration in an external browser from this screen.</Text>
    </View>
  );
}
