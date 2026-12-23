import { requireNativeModule } from "expo-modules-core";

export type PaystackPaymentSheetResult = {
  status: "completed" | "cancelled" | "failed";
  reference?: string;
  message?: string;
};

type PaystackPaymentSheetModule = {
  present(publicKey: string, accessCode: string): Promise<PaystackPaymentSheetResult>;
};

export default requireNativeModule<PaystackPaymentSheetModule>("PaystackPaymentSheet");
