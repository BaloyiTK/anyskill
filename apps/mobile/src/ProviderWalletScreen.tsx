import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "./api";

type WalletTransaction = {
  id: string;
  type: string;
  status: string;
  amount: string;
  currency: string;
  balanceAfter: string;
  description: string;
  createdAt: string;
  engagementId: string | null;
};

type WalletResponse = {
  currency: string;
  availableBalance: string;
  pendingBalance: string;
  updatedAt: string | null;
  transactions: WalletTransaction[];
};

const money = (amount: string | number, currency = "ZAR") =>
  new Intl.NumberFormat("en-ZA", { style: "currency", currency, minimumFractionDigits: 2 }).format(Number(amount) || 0);

export function ProviderWalletScreen({ onBack }: { onBack: () => void }) {
  const [wallet, setWallet] = useState<WalletResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const result = await apiRequest<WalletResponse>("/marketplace/provider-wallet", {}, true);
      setWallet(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't load your wallet.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void load(true); }} />}
    >
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
        <Text style={styles.backText}>‹  Back to Home</Text>
      </Pressable>
      <Text style={styles.kicker}>SERVICE PROVIDER</Text>
      <Text style={styles.title}>My Wallet</Text>
      <Text style={styles.subtitle}>Your earnings from completed and paid services.</Text>

      {loading && !wallet ? (
        <View style={styles.loading}><ActivityIndicator color="#176B55" /><Text style={styles.muted}>Loading wallet…</Text></View>
      ) : (
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>AVAILABLE BALANCE</Text>
          <Text style={styles.balance}>{money(wallet?.availableBalance ?? "0.00", wallet?.currency ?? "ZAR")}</Text>
          <View style={styles.pendingRow}>
            <Text style={styles.pendingLabel}>Pending balance</Text>
            <Text style={styles.pendingValue}>{money(wallet?.pendingBalance ?? "0.00", wallet?.currency ?? "ZAR")}</Text>
          </View>
        </View>
      )}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => { void load(); }}><Text style={styles.retry}>Try again</Text></Pressable>
        </View>
      ) : null}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Wallet activity</Text>
        <Text style={styles.sectionCaption}>Latest 50 transactions</Text>
      </View>
      {!loading && !error && (wallet?.transactions.length ?? 0) === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>No wallet activity yet</Text>
          <Text style={styles.muted}>Your share of a service payment will appear here after the Customer's payment is confirmed.</Text>
        </View>
      ) : null}
      {(wallet?.transactions ?? []).map((item) => (
        <View key={item.id} style={styles.transaction}>
          <View style={styles.transactionIcon}><Text style={styles.transactionPlus}>＋</Text></View>
          <View style={styles.transactionCopy}>
            <Text style={styles.transactionTitle}>{item.description}</Text>
            <Text style={styles.transactionDate}>{new Date(item.createdAt).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}</Text>
            <Text style={styles.transactionStatus}>{item.status.replace(/_/g, " ")}</Text>
          </View>
          <Text style={styles.transactionAmount}>+{money(item.amount, item.currency)}</Text>
        </View>
      ))}
      <Text style={styles.footerNote}>Withdrawal options will be shown in your wallet once payout methods are enabled. Your available balance remains in your AnySkill wallet until then.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#FFFFFF" },
  content: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 34 },
  back: { alignSelf: "flex-start", paddingVertical: 9, paddingRight: 12, marginBottom: 20 },
  backText: { color: "#176B55", fontSize: 13, fontWeight: "800" },
  kicker: { color: "#66756D", fontSize: 10, fontWeight: "900", letterSpacing: 1.3 },
  title: { color: "#15251E", fontSize: 28, fontWeight: "900", marginTop: 5 },
  subtitle: { color: "#66756D", fontSize: 12, lineHeight: 18, marginTop: 5 },
  balanceCard: { backgroundColor: "#176B55", borderRadius: 16, padding: 20, marginTop: 22 },
  balanceLabel: { color: "#D9EEE6", fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  balance: { color: "#FFFFFF", fontSize: 34, fontWeight: "900", marginTop: 9 },
  pendingRow: { borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.22)", marginTop: 18, paddingTop: 13, flexDirection: "row", justifyContent: "space-between" },
  pendingLabel: { color: "#D9EEE6", fontSize: 12 },
  pendingValue: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  loading: { minHeight: 130, alignItems: "center", justifyContent: "center", gap: 10 },
  muted: { color: "#66756D", fontSize: 12, lineHeight: 18 },
  errorBox: { backgroundColor: "#FDECEC", borderRadius: 10, padding: 13, marginTop: 14 },
  errorText: { color: "#A12D2D", fontSize: 12 },
  retry: { color: "#176B55", fontWeight: "800", marginTop: 8 },
  sectionHeader: { marginTop: 28, marginBottom: 12 },
  sectionTitle: { color: "#15251E", fontSize: 17, fontWeight: "900" },
  sectionCaption: { color: "#66756D", fontSize: 10, marginTop: 3 },
  empty: { borderWidth: 1, borderColor: "#E1E8E3", borderRadius: 12, padding: 16, gap: 6 },
  emptyTitle: { color: "#15251E", fontSize: 13, fontWeight: "800" },
  transaction: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: "#E1E8E3" },
  transactionIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: "#E8F4ED", alignItems: "center", justifyContent: "center" },
  transactionPlus: { color: "#176B55", fontSize: 20, fontWeight: "800" },
  transactionCopy: { flex: 1 },
  transactionTitle: { color: "#15251E", fontSize: 12, fontWeight: "800" },
  transactionDate: { color: "#66756D", fontSize: 10, marginTop: 3 },
  transactionStatus: { color: "#176B55", fontSize: 9, fontWeight: "800", marginTop: 4 },
  transactionAmount: { color: "#176B55", fontSize: 12, fontWeight: "900" },
  footerNote: { color: "#66756D", fontSize: 10, lineHeight: 16, marginTop: 20 },
});
