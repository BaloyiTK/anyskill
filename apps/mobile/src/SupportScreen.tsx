import { useCallback, useEffect, useRef, useState } from "react";
import { Text, TextInput } from "./Typography";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { apiRequest } from "./api";

type TicketMessage = { id: string; body: string; staffOnly?: boolean; createdAt: string; sender?: { id?: string; email?: string } };
type Ticket = { id: string; customerId: string; subject: string; category: string; status: string; priority: string; updatedAt: string; messages?: TicketMessage[] };
type Props = { onBack: () => void };
const categories = ["ACCOUNT", "PAYMENTS", "BOOKING", "PROVIDER", "SAFETY", "TECHNICAL", "OTHER"];
const statusLabel = (value: string) => value.replaceAll("_", " ");

export function SupportScreen({ onBack }: Props) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("OTHER");
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [creating, setCreating] = useState(false);
  const hasLoadedTickets = useRef(false);

  const loadTickets = useCallback(async () => {
    if (!hasLoadedTickets.current) setLoading(true);
    setError("");
    try {
      setTickets(await apiRequest<Ticket[]>("/support/tickets", {}, true));
      hasLoadedTickets.current = true;
    }
    catch (e) { setError(e instanceof Error ? e.message : "Your support requests could not be loaded."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void loadTickets(); }, [loadTickets]);

  const openTicket = async (ticketId: string) => {
    setBusy(true); setError("");
    try { setSelected(await apiRequest<Ticket>(`/support/tickets/${encodeURIComponent(ticketId)}`, {}, true)); }
    catch (e) { setError(e instanceof Error ? e.message : "This support request could not be opened."); }
    finally { setBusy(false); }
  };

  const createTicket = async () => {
    if (busy || subject.trim().length < 5 || message.trim().length < 5) return;
    setBusy(true); setError("");
    try {
      const created = await apiRequest<Ticket>("/support/tickets", { method: "POST", body: JSON.stringify({ subject: subject.trim(), category, message: message.trim() }) }, true);
      setSubject(""); setMessage(""); setCreating(false); await loadTickets(); setSelected(created);
    } catch (e) { setError(e instanceof Error ? e.message : "Your support request could not be submitted."); }
    finally { setBusy(false); }
  };

  const sendReply = async () => {
    if (!selected || busy || !reply.trim()) return;
    setBusy(true); setError("");
    try {
      const updated = await apiRequest<Ticket>(`/support/tickets/${encodeURIComponent(selected.id)}/messages`, { method: "POST", body: JSON.stringify({ body: reply.trim() }) }, true);
      setSelected(updated); setReply(""); await loadTickets();
    } catch (e) { setError(e instanceof Error ? e.message : "Your reply could not be sent."); }
    finally { setBusy(false); }
  };

  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel={selected ? "Back to all support requests" : "Back to profile"} onPress={selected ? () => setSelected(null) : onBack} style={styles.back}><Text style={styles.backText}>‹  {selected ? "All requests" : "Profile"}</Text></Pressable>
      <Text style={styles.title}>Help & support</Text>
      <Text style={styles.subtitle}>Contact the AnySkill support team and track your requests.</Text>
    </View>
    {loading && !hasLoadedTickets.current && !selected ? <View style={styles.center}><ActivityIndicator color="#207E52" /><Text style={styles.muted}>Loading your requests…</Text></View> : selected ? <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <View style={styles.ticketCard}>
        <Text style={styles.ticketTitle}>{selected.subject}</Text>
        <Text style={styles.muted}>{selected.category} · {statusLabel(selected.status)} · {selected.priority}</Text>
      </View>
      {(selected.messages ?? []).filter(item => !item.staffOnly).map(item => <View key={item.id} style={[styles.message, item.sender?.id !== selected.customerId ? styles.agentMessage : styles.customerMessage]}>
        <Text style={styles.messageSender}>{item.sender?.id !== selected.customerId ? "AnySkill support" : "You"}</Text>
        <Text style={styles.messageBody}>{item.body}</Text>
        <Text style={styles.messageDate}>{new Date(item.createdAt).toLocaleString()}</Text>
      </View>)}
      {["RESOLVED", "CLOSED"].includes(selected.status) ? <Text style={styles.muted}>This request has been resolved. Create a new request if you need more help.</Text> : <>
        <TextInput value={reply} onChangeText={setReply} placeholder="Write a reply…" multiline maxLength={4000} textAlignVertical="top" accessibilityLabel="Write a reply" style={styles.textArea} />
        <Pressable accessibilityRole="button" accessibilityLabel="Send support reply" accessibilityState={{ disabled: busy || !reply.trim(), busy }} disabled={busy || !reply.trim()} onPress={() => void sendReply()} style={[styles.primaryButton, (busy || !reply.trim()) && styles.disabled]}><Text style={styles.primaryText}>{busy ? "Sending…" : "Send reply"}</Text></Pressable>
      </>}
    </ScrollView> : <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <Pressable accessibilityRole="button" accessibilityLabel={creating ? "Cancel new support request" : "Create support request"} onPress={() => setCreating(!creating)} style={styles.primaryButton}><Text style={styles.primaryText}>{creating ? "Cancel new request" : "＋  Create support request"}</Text></Pressable>
      {creating ? <View style={styles.ticketCard}>
        <Text style={styles.fieldLabel}>What do you need help with?</Text>
        <TextInput value={subject} onChangeText={setSubject} placeholder="Brief subject (at least 5 characters)" maxLength={160} accessibilityLabel="Support request subject" style={styles.input} />
        <Text style={styles.fieldLabel}>Category</Text>
        <View style={styles.categories}>{categories.map(item => <Pressable key={item} accessibilityRole="radio" accessibilityState={{ selected: category === item }} onPress={() => setCategory(item)} style={[styles.category, category === item && styles.categorySelected]}><Text style={[styles.categoryText, category === item && styles.categoryTextSelected]}>{statusLabel(item)}</Text></Pressable>)}</View>
        <Text style={styles.fieldLabel}>Describe the issue</Text>
        <TextInput value={message} onChangeText={setMessage} placeholder="Include the details that will help us assist you…" multiline maxLength={4000} textAlignVertical="top" accessibilityLabel="Describe your support issue" style={[styles.textArea, { minHeight: 120 }]} />
        <Pressable accessibilityRole="button" accessibilityLabel="Submit support request" accessibilityState={{ disabled: busy || subject.trim().length < 5 || message.trim().length < 5, busy }} disabled={busy || subject.trim().length < 5 || message.trim().length < 5} onPress={() => void createTicket()} style={[styles.primaryButton, (busy || subject.trim().length < 5 || message.trim().length < 5) && styles.disabled]}><Text style={styles.primaryText}>{busy ? "Submitting…" : "Submit request"}</Text></Pressable>
      </View> : null}
      <Text style={styles.sectionTitle}>Your requests</Text>
      {tickets.length ? tickets.map(ticket => <Pressable key={ticket.id} accessibilityRole="button" accessibilityLabel={"Support request: " + ticket.subject + ". " + statusLabel(ticket.status) + ". Updated " + new Date(ticket.updatedAt).toLocaleDateString()} onPress={() => void openTicket(ticket.id)} style={styles.ticketRow}>
        <View style={{ flex: 1 }}><Text style={styles.ticketTitle}>{ticket.subject}</Text><Text style={styles.muted}>{ticket.category} · Updated {new Date(ticket.updatedAt).toLocaleDateString()}</Text></View>
        <View style={styles.status}><Text style={styles.statusText}>{statusLabel(ticket.status)}</Text></View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>) : <Text style={styles.muted}>You have not submitted a support request yet.</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh support requests" onPress={() => void loadTickets()} style={styles.refresh}><Text style={styles.refreshText}>Refresh requests</Text></Pressable>
    </ScrollView>}
    {!!error && <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}><Text style={styles.errorText}>{error}</Text><Pressable accessibilityRole="button" accessibilityLabel="Retry loading support requests" onPress={() => void loadTickets()} style={{ minHeight: 48, justifyContent: "center" }}><Text style={styles.refreshText}>Try again</Text></Pressable></View>}
    {busy && selected ? <View style={styles.busyOverlay}><ActivityIndicator color="#207E52" /></View> : null}
  </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#F7F9F8" },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: "#DDE5DF" },
  back: { alignSelf: "flex-start", minHeight: 48, justifyContent: "center", paddingRight: 16 },
  backText: { color: "#207E52", fontSize: 15, fontWeight: "700" },
  title: { color: "#191F1C", fontSize: 25, fontWeight: "800", marginTop: 4 },
  subtitle: { color: "#59645E", fontSize: 13, marginTop: 5 },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  muted: { color: "#59645E", fontSize: 12, lineHeight: 18 },
  primaryButton: { backgroundColor: "#207E52", borderRadius: 999, paddingHorizontal: 16, minHeight: 48, justifyContent: "center", alignItems: "center" },
  primaryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  disabled: { opacity: 0.45 },
  ticketCard: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 16, padding: 14, gap: 9 },
  input: { borderWidth: 1, borderColor: "#D6E1DA", backgroundColor: "#FFFFFF", borderRadius: 14, padding: 12, minHeight: 52, fontSize: 16, color: "#191F1C" },
  textArea: { borderWidth: 1, borderColor: "#D6E1DA", backgroundColor: "#FFFFFF", borderRadius: 14, padding: 12, minHeight: 110, fontSize: 16, textAlignVertical: "top", color: "#191F1C" },
  fieldLabel: { color: "#191F1C", fontWeight: "700", fontSize: 13 },
  categories: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  category: { borderWidth: 1, borderColor: "#D6E1DA", borderRadius: 999, minHeight: 48, justifyContent: "center", paddingHorizontal: 12 },
  categorySelected: { borderColor: "#207E52", backgroundColor: "#E8F4ED" },
  categoryText: { color: "#59645E", fontSize: 11, fontWeight: "600" },
  categoryTextSelected: { color: "#207E52" },
  sectionTitle: { color: "#191F1C", fontSize: 17, fontWeight: "800", marginTop: 8 },
  ticketRow: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 10, padding: 13, flexDirection: "row", alignItems: "center", gap: 9 },
  ticketTitle: { color: "#191F1C", fontSize: 14, fontWeight: "700" },
  status: { backgroundColor: "#E8F4ED", borderRadius: 7, paddingVertical: 5, paddingHorizontal: 7 },
  statusText: { color: "#207E52", fontSize: 9, fontWeight: "800" },
  chevron: { color: "#59645E", fontSize: 22 },
  refresh: { alignSelf: "center", minHeight: 48, justifyContent: "center", paddingHorizontal: 16 },
  refreshText: { color: "#207E52", fontWeight: "700", fontSize: 13 },
  message: { borderRadius: 12, padding: 12, maxWidth: "90%", gap: 5 },
  agentMessage: { alignSelf: "flex-start", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF" },
  customerMessage: { alignSelf: "flex-end", backgroundColor: "#E8F4ED" },
  messageSender: { color: "#207E52", fontWeight: "700", fontSize: 11 },
  messageBody: { color: "#191F1C", fontSize: 14, lineHeight: 20 },
  messageDate: { color: "#59645E", fontSize: 10 },
  error: { margin: 14, padding: 12, backgroundColor: "#FFF0F0", borderRadius: 8, gap: 6 },
  errorText: { color: "#A12D2D", fontSize: 12 },
  busyOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(255,255,255,0.35)", alignItems: "center", justifyContent: "center" },
});
