import { useCallback, useEffect, useRef, useState } from "react";
import { designSystem } from "./design-system";
import { Text } from "./Typography";
import type { ReactNode } from "react";
import { BackHandler, Pressable, ScrollView, View } from "react-native";
import { ContentLoader } from "./ContentLoader";
import { apiRequest } from "./api";

type Mode = "seeker" | "provider";
type Engagement = {
  status?: string;
  hourlyRate?: string | number | null;
  perKilometreRate?: string | number | null;
  estimatedHours?: string | number | null;
  estimatedTotal?: string | number | null;
  finalAmountDue?: string | number | null;
  estimateNotes?: string | null;
  paymentStatus?: string | null;
  providerPayoutStatus?: string | null;
  providerEnRouteAt?: string | null;
  providerArrivedAt?: string | null;
  assessmentStartedAt?: string | null;
  assessmentCompletedAt?: string | null;
  workStartedAt?: string | null;
  workEndedAt?: string | null;
  finalApprovedAt?: string | null;
  completionSubmissions?: Array<{ id: string; status: string; submittedAt: string; reviewedAt?: string | null; notes?: string }>;
  adjustments?: Array<{ id: string; status: string; requestedAmount: string | number; reason?: string; decisionNote?: string | null }>;
  disputes?: Array<{ id: string; status: string; reason: string; resolutionNote?: string | null; resolvedAt?: string | null }>;
  review?: { skillRating?: number; platformRating?: number; comment?: string | null } | null;
  seekerReview?: { rating?: number; comment?: string | null } | null;
};
type RequestRecord = {
  id: string;
  title?: string;
  skillCategory?: string;
  description?: string;
  location?: string | null;
  pickupLocation?: string | null;
  destinationLocation?: string | null;
  deliveryMode?: string;
  preferredStartAt?: string | null;
  createdAt?: string;
  status?: string;
  jobEngagement?: Engagement | null;
  providerResponses?: Array<{
    id: string;
    status: string;
    createdAt?: string;
    hourlyRateAtOffer?: string | number | null;
    perKilometreRateAtOffer?: string | number | null;
    provider?: { providerProfile?: { publicName?: string | null } | null } | null;
  }>;
};
type ProviderJobRecord = Engagement & {
  request: RequestRecord;
  seeker?: { firstName?: string; lastName?: string } | null;
};
type TimelineEvent = { label: string; at: string };

const C = { ink: designSystem.colors.ink, muted: designSystem.colors.muted, primary: designSystem.colors.primary, border: designSystem.colors.border, danger: designSystem.colors.danger, green: designSystem.colors.accent };

function dateTime(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString(undefined, {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  });
}
function amount(value?: string | number | null): string | null {
  if (value == null || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? `R ${numeric.toFixed(2)}` : null;
}
function titleCase(value?: string | null): string {
  if (!value) return "Not recorded";
  return value.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={{ paddingHorizontal: 18, paddingVertical: 17, borderBottomWidth: 1, borderBottomColor: "#EEF1EF" }}>
    <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700", marginBottom: 13 }}>{title}</Text>
    {children}
  </View>;
}
function DetailLine({ label, value }: { label: string; value?: string | null | undefined }) {
  if (!value) return null;
  return <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 16, paddingVertical: 5 }}>
    <Text style={{ color: C.muted, fontSize: 13, flex: 1 }}>{label}</Text>
    <Text style={{ color: C.ink, fontSize: 13, fontWeight: "500", flex: 1, textAlign: "right" }}>{value}</Text>
  </View>;
}

export function RequestDetailsScreen({ mode, requestId, onBack }: { mode: Mode; requestId: string | null; onBack: () => void }) {
  const [record, setRecord] = useState<RequestRecord | ProviderJobRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const loadVersionRef = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersionRef.current;
    const isCurrent = () => version === loadVersionRef.current;
    if (!requestId) {
      setRecord(null);
      setError("The selected activity could not be identified. Return to Activities and try again.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    setRecord(null);
    try {
      if (mode === "provider") {
        const jobs = await apiRequest<ProviderJobRecord[]>(`/marketplace/my-jobs?requestId=${encodeURIComponent(requestId)}`, { cache: "no-store" }, true);
        if (!isCurrent()) return;
        const selected = jobs.find((job) => job.request?.id === requestId);
        if (!selected) throw new Error("This activity is no longer available. Return to Activities and refresh the list.");
        setRecord(selected);
      } else {
        const requests = await apiRequest<RequestRecord[]>(`/marketplace/my-requests?requestId=${encodeURIComponent(requestId)}`, { cache: "no-store" }, true);
        if (!isCurrent()) return;
        const selected = requests.find((request) => request.id === requestId);
        if (!selected) throw new Error("This activity is no longer available. Return to Activities and refresh the list.");
        setRecord(selected);
      }
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : "Could not load request details. Please try again.");
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [mode, requestId]);

  useEffect(() => {
    void load();
    return () => { loadVersionRef.current += 1; };
  }, [load]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { onBack(); return true; });
    return () => subscription.remove();
  }, [onBack]);

  const providerRecord = mode === "provider" ? record as ProviderJobRecord | null : null;
  const request = mode === "provider" ? providerRecord?.request : record as RequestRecord | null;
  const engagement: Engagement | null = mode === "provider"
    ? providerRecord ?? null
    : (record as RequestRecord | null)?.jobEngagement ?? null;
  const responses = (record as RequestRecord | null)?.providerResponses ?? [];
  const selectedOffer = responses.find((offer) => offer.id === (engagement as (Engagement & { responseId?: string | null }) | null)?.responseId)
    ?? responses.find((offer) => offer.status === "SELECTED");
  const status = request?.status === "CANCELLED" || engagement?.status === "CANCELLED"
    ? "CANCELLED"
    : engagement?.status ?? request?.status;
  const isDriving = (request?.skillCategory ?? "").trim().toLowerCase() === "driving";
  const personName = mode === "provider"
    ? [providerRecord?.seeker?.firstName, providerRecord?.seeker?.lastName].filter(Boolean).join(" ")
    : selectedOffer?.provider?.providerProfile?.publicName ?? "";

  const timeline: TimelineEvent[] = [];
  const addEvent = (label: string, at?: string | null) => { if (at) timeline.push({ label, at }); };
  addEvent("Request submitted", request?.createdAt);
  addEvent("Service Provider selected", selectedOffer?.createdAt);
  addEvent("Service Provider en route", engagement?.providerEnRouteAt);
  addEvent("Service Provider arrived", engagement?.providerArrivedAt);
  addEvent("Assessment started", engagement?.assessmentStartedAt);
  addEvent("Assessment completed", engagement?.assessmentCompletedAt);
  addEvent("Service started", engagement?.workStartedAt);
  addEvent("Service completed", engagement?.workEndedAt);
  addEvent("Final amount approved", engagement?.finalApprovedAt);
  for (const submission of engagement?.completionSubmissions ?? []) {
    addEvent(submission.status === "APPROVED" ? "Completion approved" : "Completion submitted", submission.reviewedAt ?? submission.submittedAt);
  }
  timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const hourlyRate = mode === "seeker" && selectedOffer?.hourlyRateAtOffer != null
    ? selectedOffer.hourlyRateAtOffer
    : engagement?.hourlyRate;
  const perKmRate = mode === "seeker" && selectedOffer?.perKilometreRateAtOffer != null
    ? selectedOffer.perKilometreRateAtOffer
    : engagement?.perKilometreRate;
  const total = amount(engagement?.finalAmountDue ?? engagement?.estimatedTotal);
  const review = mode === "provider" ? engagement?.review : engagement?.seekerReview;
  const rating = review && ("skillRating" in review ? review.skillRating : "rating" in review ? review.rating : undefined);

  return <View style={{ flex: 1, backgroundColor: "#FFFFFF" }}>
    <View style={{ minHeight: 54, flexDirection: "row", alignItems: "center", paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: "#EEF1EF" }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to Activities" hitSlop={10} onPress={onBack} style={{ width: 48, height: 48, justifyContent: "center" }}>
        <Text style={{ color: C.ink, fontSize: 29, lineHeight: 32 }}>‹</Text>
      </Pressable>
      <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>Request details</Text>
      <View style={{ flex: 1 }} />
      {!loading && status ? <Text style={{ color: status === "COMPLETED" ? C.green : status === "CANCELLED" ? C.danger : C.primary, fontSize: 11, fontWeight: "700" }}>{titleCase(status)}</Text> : null}
    </View>

    {loading ? <ContentLoader variant="page" rows={3} label="Loading request details" /> : error ? <View style={{ flex: 1, justifyContent: "center", padding: 22 }}>
      <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 14, lineHeight: 21 }}>{error}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Retry loading request details" onPress={() => void load()} style={{ alignSelf: "flex-start", minHeight: 48, justifyContent: "center", paddingHorizontal: 12, marginTop: 8 }}>
        <Text style={{ color: C.primary, fontSize: 14, fontWeight: "700" }}>Try again</Text>
      </Pressable>
    </View> : request ? <ScrollView contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
      <View style={{ paddingHorizontal: 18, paddingVertical: 19 }}>
        <Text style={{ color: C.muted, fontSize: 11, letterSpacing: 0.5 }}>REQUEST DETAILS</Text>
        <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 21, fontWeight: "700", marginTop: 5 }}>{request.skillCategory || request.title || "Service request"}</Text>
        <Text style={{ color: C.muted, fontSize: 12, marginTop: 5 }}>{request.id}</Text>
        {dateTime(request.createdAt) ? <Text style={{ color: C.muted, fontSize: 12, marginTop: 3 }}>{dateTime(request.createdAt)}</Text> : null}
      </View>

      <Section title="Request information">
        {request.title && request.title !== request.skillCategory ? <Text style={{ color: C.ink, fontSize: 14, fontWeight: "600" }}>{request.title}</Text> : null}
        {request.description ? <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19, marginTop: 5 }}>{request.description}</Text> : null}
        <View style={{ marginTop: 10 }}>
          <DetailLine label="Skill" value={request.skillCategory} />
          <DetailLine label="Service type" value={titleCase(request.deliveryMode)} />
          {isDriving ? <>
            <DetailLine label="Pickup location" value={request.pickupLocation} />
            <DetailLine label="Destination" value={request.destinationLocation ?? request.location} />
          </> : <DetailLine label="Site location" value={request.location ?? (request.deliveryMode === "REMOTE" ? "Remote service" : null)} />}
          <DetailLine label="Preferred time" value={dateTime(request.preferredStartAt)} />
        </View>
      </Section>

      <Section title="People">
        <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 6 }}>
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: "#F1F4F2", alignItems: "center", justifyContent: "center", marginRight: 11 }}>
            <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>{mode === "seeker" ? "Y" : "S"}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.muted, fontSize: 11 }}>CUSTOMER</Text>
            <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>{mode === "provider" ? personName || "Customer details unavailable" : "You"}</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 6 }}>
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: "#F1F4F2", alignItems: "center", justifyContent: "center", marginRight: 11 }}>
            <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>{mode === "provider" ? "Y" : "P"}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.muted, fontSize: 11 }}>SERVICE PROVIDER</Text>
            <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>{mode === "provider" ? "You" : personName || "Service Provider details unavailable"}</Text>
          </View>
        </View>
      </Section>

      {engagement ? <Section title="Agreed terms">
        <DetailLine label={isDriving ? "Rate per kilometre" : "Agreed rate"} value={isDriving ? amount(perKmRate) : (amount(hourlyRate) ? `${amount(hourlyRate)} / hour` : null)} />
        {!isDriving ? <DetailLine label="Agreed hours" value={engagement.estimatedHours == null ? null : `${Number(engagement.estimatedHours)} hours`} /> : null}
        {engagement.estimateNotes ? <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19, marginTop: 8 }}>{engagement.estimateNotes}</Text> : null}
      </Section> : null}

      <Section title="Activity history">
        {timeline.length ? timeline.map((event, index) => <View key={`${event.label}-${event.at}-${index}`} style={{ flexDirection: "row", alignItems: "flex-start", paddingVertical: 7 }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: C.green, marginTop: 4, marginRight: 12 }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>{event.label}</Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>{dateTime(event.at)}</Text>
          </View>
        </View>) : <Text style={{ color: C.muted, fontSize: 13 }}>No timestamped activity is available yet.</Text>}
      </Section>

      {total || engagement?.paymentStatus ? <Section title="Payment summary">
        <DetailLine label="Final amount" value={total} />
        <DetailLine label="Payment status" value={engagement?.paymentStatus ? titleCase(engagement.paymentStatus) : null} />
        {mode === "provider" ? <DetailLine label="Payout status" value={engagement?.providerPayoutStatus ? titleCase(engagement.providerPayoutStatus) : null} /> : null}
      </Section> : null}

      {review ? <Section title="Feedback">
        {rating != null ? <Text style={{ color: "#B7791F", fontSize: 15, fontWeight: "700" }}>{"★".repeat(Math.max(0, Math.min(5, Number(rating))))}</Text> : null}
        {review.comment ? <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19, marginTop: 5 }}>{review.comment}</Text> : null}
      </Section> : null}

      <Section title="Disputes and resolutions">
        {(engagement?.disputes?.length ?? 0) > 0
          ? engagement?.disputes?.map((dispute) => <View key={dispute.id} style={{ paddingVertical: 5 }}>
              <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>{titleCase(dispute.status)}</Text>
              <Text style={{ color: C.muted, fontSize: 13, marginTop: 4 }}>{dispute.reason}</Text>
              {dispute.resolutionNote ? <Text style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>Resolution: {dispute.resolutionNote}</Text> : null}
              <DetailLine label="Resolved" value={dateTime(dispute.resolvedAt)} />
            </View>)
          : <Text style={{ color: C.muted, fontSize: 13 }}>No dispute recorded.</Text>}
      </Section>
    </ScrollView> : null}
  </View>;
}
