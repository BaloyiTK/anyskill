import { useCallback, useEffect, useState } from "react";
import { Text, TextInput } from "./Typography";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { apiRequest } from "./api";

type Wallet = { currency: string; availableBalance: string; pendingBalance: string; transactions: Array<{ id: string; type: string; status: string; amount: string; currency: string; description: string; createdAt: string }> };
type Bank = { code: string; name: string };
type Account = { id: string; bankName: string; accountName: string; accountLastFour: string };
type Withdrawal = { id: string; amount: string; currency: string; status: string; createdAt: string; bankAccount: { bankName: string; accountLastFour: string } };
const money = (v: string | number, c = "ZAR") => new Intl.NumberFormat("en-ZA", { style: "currency", currency: c }).format(Math.abs(Number(v) || 0));
const jsonPost = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export function ProviderWalletScreen({ onBack }: { onBack: () => void }) {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [history, setHistory] = useState<Withdrawal[]>([]);
  const [selected, setSelected] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [documentType, setDocumentType] = useState("identityNumber");
  const [documentNumber, setDocumentNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [withdrawKey, setWithdrawKey] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true); else setLoading(true);
    setError("");
    try {
      const [walletResult, banksResult, accountsResult, historyResult] = await Promise.allSettled([
        apiRequest<Wallet>("/marketplace/provider-wallet", {}, true),
        apiRequest<Bank[]>("/marketplace/provider-payouts/banks", {}, true),
        apiRequest<Account[]>("/marketplace/provider-payouts/bank-accounts", {}, true),
        apiRequest<Withdrawal[]>("/marketplace/provider-payouts/withdrawals", {}, true),
      ]);
      if (walletResult.status === "rejected") throw walletResult.reason;
      setWallet(walletResult.value);
      setBanks(banksResult.status === "fulfilled" ? banksResult.value : []);
      setAccounts(accountsResult.status === "fulfilled" ? accountsResult.value : []);
      setHistory(historyResult.status === "fulfilled" ? historyResult.value : []);
      const firstAccount = accountsResult.status === "fulfilled" ? accountsResult.value[0] : undefined;
      setSelected(current => current || firstAccount?.id || "");
      const unavailable = [
        ...(banksResult.status === "rejected" ? ["bank list"] : []),
        ...(accountsResult.status === "rejected" ? ["saved bank accounts"] : []),
        ...(historyResult.status === "rejected" ? ["withdrawal history"] : []),
      ];
      if (unavailable.length) setError("Wallet balance loaded, but " + unavailable.join(", ") + " could not be loaded. Pull to refresh.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load wallet."); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const addBank = async () => {
    const bank = banks.find(b => b.code === bankCode);
    if (!bank || !accountName.trim() || !accountNumber.trim() || !documentNumber.trim()) { setError("Complete all bank verification fields."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest("/marketplace/provider-payouts/bank-accounts", jsonPost({
        bankCode: bank.code, bankName: bank.name, accountName: accountName.trim(), accountNumber: accountNumber.trim(),
        documentType, documentNumber: documentNumber.trim(), accountType: "personal",
      }), true);
      setAccountName(""); setAccountNumber(""); setDocumentNumber(""); setBankCode(""); setShowAdd(false);
      setNotice("Bank account verified and saved.");
      await load(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Bank verification failed."); }
    finally { setBusy(false); }
  };

  const withdraw = async () => {
    const value = Number(amount);
    if (!selected || !Number.isFinite(value) || value <= 0) { setError("Select a bank account and enter a valid amount."); return; }
    if (value > Number(wallet?.availableBalance || 0)) { setError("Insufficient available balance."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const key = withdrawKey || ("wallet-withdraw-" + Date.now() + "-" + Math.floor(Math.random() * 1000000));
      if (!withdrawKey) setWithdrawKey(key);
      const result = await apiRequest<{ reference: string; status: string }>("/marketplace/provider-payouts/withdrawals", jsonPost({
        bankAccountId: selected, amount: value.toFixed(2), idempotencyKey: key,
      }), true);
      setAmount(""); setWithdrawKey("");
      setNotice("Withdrawal " + result.reference + " submitted. Status: " + result.status.replace(/_/g, " ") + ".");
      await load(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Withdrawal request failed."); }
    finally { setBusy(false); }
  };

  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void load(true); }} />}>
    <Pressable accessibilityRole="button" accessibilityLabel="Back to Home" onPress={onBack} style={styles.back}><Text style={styles.backText}>‹  Back to Home</Text></Pressable>
    <Text style={styles.kicker}>SERVICE PROVIDER</Text><Text style={styles.title}>My Wallet</Text>
    <Text style={styles.subtitle}>Your earnings from completed and paid services.</Text>
    {loading && !wallet ? <View style={styles.loading}><ActivityIndicator color="#207E52" /><Text style={styles.muted}>Loading wallet…</Text></View> :
      <View style={styles.balanceCard}><Text style={styles.balanceLabel}>AVAILABLE BALANCE</Text>
        <Text style={styles.balance}>{money(wallet?.availableBalance || "0")}</Text>
        <View style={styles.pendingRow}><Text style={styles.pendingLabel}>Pending balance</Text><Text style={styles.pendingValue}>{money(wallet?.pendingBalance || "0")}</Text></View>
      </View>}
    <View style={styles.testNotice}><Text style={styles.testNoticeText}>PAYSTACK TEST MODE — transfers are sandbox only. No real money is paid out.</Text></View>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {notice ? <Text accessibilityRole="status" style={styles.notice}>{notice}</Text> : null}

    <Text style={styles.sectionTitle}>Bank accounts</Text>
    {accounts.map(a => <Pressable key={a.id} accessibilityRole="radio" accessibilityLabel={`${a.bankName}, ${a.accountName}, account ending ${a.accountLastFour}`} accessibilityState={{ selected: selected === a.id }} style={styles.account} onPress={() => setSelected(a.id)}>
      <View style={[styles.radio, selected === a.id && styles.radioOn]} />
      <View style={{ flex: 1 }}><Text style={styles.rowTitle}>{a.bankName}</Text><Text style={styles.muted}>{a.accountName} · •••• {a.accountLastFour}</Text></View>
      {selected === a.id ? <Text style={styles.selected}>Selected</Text> : null}
    </Pressable>)}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAdd }} style={styles.outline} onPress={() => setShowAdd(v => !v)}><Text style={styles.outlineText}>{showAdd ? "Close" : "+ Add bank account"}</Text></Pressable>
    {showAdd ? <View style={styles.form}>
      <Text style={styles.rowTitle}>Verify bank account</Text>
      <Text style={styles.field}>Choose bank</Text>
      <View style={styles.bankList}>{banks.map(b => <Pressable key={b.code} accessibilityRole="radio" accessibilityLabel={b.name} accessibilityState={{ selected: bankCode === b.code }} onPress={() => setBankCode(b.code)} style={[styles.bankChip, bankCode === b.code && styles.bankChipOn]}><Text style={styles.bankText}>{b.name}</Text></Pressable>)}</View>
      <Text style={styles.field}>Account holder name</Text><TextInput accessibilityLabel="Account holder name" value={accountName} onChangeText={setAccountName} style={styles.input} placeholder="Name on account" />
      <Text style={styles.field}>Account number</Text><TextInput accessibilityLabel="Bank account number" value={accountNumber} onChangeText={setAccountNumber} style={styles.input} keyboardType="number-pad" placeholder="Bank account number" />
      <Text style={styles.field}>Verification document</Text>
      <View style={styles.bankList}>
        <Pressable accessibilityRole="radio" accessibilityLabel="South African ID" accessibilityState={{ selected: documentType === "identityNumber" }} onPress={() => setDocumentType("identityNumber")} style={[styles.bankChip, documentType === "identityNumber" && styles.bankChipOn]}><Text style={styles.bankText}>SA ID</Text></Pressable>
        <Pressable accessibilityRole="radio" accessibilityLabel="Passport" accessibilityState={{ selected: documentType === "passportNumber" }} onPress={() => setDocumentType("passportNumber")} style={[styles.bankChip, documentType === "passportNumber" && styles.bankChipOn]}><Text style={styles.bankText}>Passport</Text></Pressable>
        <Pressable accessibilityRole="radio" accessibilityLabel="Business registration number" accessibilityState={{ selected: documentType === "businessRegistrationNumber" }} onPress={() => setDocumentType("businessRegistrationNumber")} style={[styles.bankChip, documentType === "businessRegistrationNumber" && styles.bankChipOn]}><Text style={styles.bankText}>Business reg.</Text></Pressable>
      </View>
      <TextInput accessibilityLabel="Verification document number" value={documentNumber} onChangeText={setDocumentNumber} style={styles.input} placeholder="ID / passport / registration number" secureTextEntry autoCapitalize="characters" />
      <Text style={styles.privacy}>This verification number is sent to Paystack only for bank validation; AnySkill does not store it.</Text>
      <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy }} style={styles.primary} onPress={() => { void addBank(); }}><Text style={styles.primaryText}>{busy ? "Verifying…" : "Verify and save bank"}</Text></Pressable>
    </View> : null}

    <Text style={styles.sectionTitle}>Withdraw funds</Text>
    {accounts.length ? <>
      <Text style={styles.field}>Amount (ZAR)</Text><TextInput accessibilityLabel="Withdrawal amount in South African rand" value={amount} onChangeText={setAmount} style={styles.input} keyboardType="decimal-pad" placeholder="0.00" />
      <Pressable accessibilityRole="button" disabled={busy || !selected || Number(wallet?.availableBalance || 0) <= 0} accessibilityState={{ disabled: busy || !selected || Number(wallet?.availableBalance || 0) <= 0 }} style={styles.primary} onPress={() => { void withdraw(); }}>
        <Text style={styles.primaryText}>{busy ? "Submitting…" : "Request withdrawal"}</Text>
      </Pressable>
    </> : <Text style={styles.muted}>Add and verify a bank account to enable withdrawals.</Text>}

    <Text style={styles.sectionTitle}>Withdrawal history</Text>
    {history.length ? history.map(w => <View key={w.id} style={styles.history}>
      <View style={{ flex: 1 }}><Text style={styles.rowTitle}>{w.bankAccount.bankName} · •••• {w.bankAccount.accountLastFour}</Text>
        <Text style={styles.muted}>{new Date(w.createdAt).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}</Text>
        <Text style={styles.status}>{w.status.replace(/_/g, " ")}</Text></View><Text style={styles.rowTitle}>{money(w.amount, w.currency)}</Text>
    </View>) : <Text style={styles.muted}>No withdrawals yet.</Text>}

    <Text style={styles.sectionTitle}>Wallet activity</Text>
    {(wallet?.transactions || []).map(t => {
      const outgoing = Number(t.amount) < 0;
      return <View key={t.id} style={styles.history}><View style={{ flex: 1 }}><Text style={styles.rowTitle}>{t.description}</Text>
        <Text style={styles.muted}>{new Date(t.createdAt).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}</Text>
        <Text style={styles.status}>{t.status}</Text></View>
        <Text style={[styles.rowTitle, outgoing && styles.outgoing]}>{outgoing ? "−" : "+"}{money(t.amount, t.currency)}</Text></View>;
    })}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen:{flex:1,backgroundColor:"#fff"},content:{padding:18,paddingBottom:36},back:{minHeight:48,justifyContent:"center",paddingVertical:12,paddingHorizontal:4,marginBottom:18},backText:{color:"#207E52",fontWeight:"800"},
  kicker:{color:"#59645E",fontSize: 11,fontWeight:"900",letterSpacing:1.2},title:{color:"#191F1C",fontSize:28,fontWeight:"900",marginTop:5},
  subtitle:{color:"#59645E",fontSize:12,marginTop:5},balanceCard:{backgroundColor:"#207E52",borderRadius:18,padding:20,marginTop:22},
  balanceLabel:{color:"#D9EEE6",fontSize: 11,fontWeight:"900"},balance:{color:"#fff",fontSize:34,fontWeight:"900",marginTop:9},
  pendingRow:{borderTopWidth:1,borderTopColor:"rgba(255,255,255,.25)",marginTop:16,paddingTop:12,flexDirection:"row",justifyContent:"space-between"},
  pendingLabel:{color:"#D9EEE6",fontSize:12},pendingValue:{color:"#fff",fontWeight:"800"},loading:{padding:40,alignItems:"center",gap:10},
  muted:{color:"#59645E",fontSize:11,lineHeight:17},testNotice:{backgroundColor:"#FFF5D9",padding:11,borderRadius:8,marginTop:14},
  testNoticeText:{color:"#735315",fontSize: 11,fontWeight:"800"},error:{color:"#A12D2D",backgroundColor:"#FDECEC",padding:10,borderRadius:8,marginTop:12},
  notice:{color:"#207E52",backgroundColor:"#E8F4ED",padding:10,borderRadius:8,marginTop:12},sectionTitle:{color:"#191F1C",fontSize:17,fontWeight:"900",marginTop:25,marginBottom:10},
  account:{flexDirection:"row",alignItems:"center",gap:10,paddingVertical:12,borderBottomWidth:1,borderBottomColor:"#DDE5DF"},
  radio:{width:17,height:17,borderRadius:9,borderWidth:1,borderColor:"#9AABA0"},radioOn:{backgroundColor:"#207E52",borderColor:"#207E52"},
  rowTitle:{color:"#191F1C",fontSize:12,fontWeight:"800"},selected:{color:"#207E52",fontSize: 11,fontWeight:"800"},
  outline:{borderWidth:1,borderColor:"#207E52",borderRadius:999,minHeight:48,paddingHorizontal:12,alignItems:"center",justifyContent:"center",marginTop:12},outlineText:{color:"#207E52",fontWeight:"800",fontSize:12},
  form:{borderWidth:1,borderColor:"#DDE5DF",borderRadius:14,padding:13,marginTop:12},field:{color:"#191F1C",fontSize:11,fontWeight:"800",marginTop:10},
  bankList:{flexDirection:"row",flexWrap:"wrap",gap:6,marginTop:7},bankChip:{borderWidth:1,borderColor:"#D9E2DC",borderRadius:999,minHeight:48,justifyContent:"center",paddingHorizontal:12,paddingVertical:9},bankChipOn:{backgroundColor:"#E8F4ED",borderColor:"#207E52"},
  bankText:{color:"#207E52",fontSize: 11},input:{borderWidth:1,borderColor:"#D9E2DC",borderRadius:14,minHeight:48,paddingHorizontal:12,paddingVertical:10,fontSize:16,marginTop:6,color:"#191F1C"},
  privacy:{color:"#59645E",fontSize: 11,lineHeight:15,marginTop:9},primary:{backgroundColor:"#207E52",borderRadius:999,padding:13,alignItems:"center",marginTop:12},
  primaryText:{color:"#fff",fontWeight:"900",fontSize:12},history:{flexDirection:"row",alignItems:"center",gap:10,paddingVertical:12,borderBottomWidth:1,borderBottomColor:"#DDE5DF"},
  status:{color:"#207E52",fontSize: 11,fontWeight:"800",marginTop:4},outgoing:{color:"#191F1C"},
});
