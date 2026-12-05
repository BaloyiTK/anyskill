import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ContentLoader } from "./ContentLoader";
import { apiRequest } from "./api";

type Mode = "seeker" | "provider";
type JobRow = {
  id: string;
  title: string;
  skillCategory?: string;
  location: string | null;
  latitude?: number | null;
  longitude?: number | null;
  deliveryMode?: "ONSITE" | "REMOTE" | "EITHER";
  status: string;
  createdAt?: string;
  preferredStartAt?: string | null;
  jobEngagement?: { status?: string; providerEnRouteAt?: string | null; providerArrivedAt?: string | null; workStartedAt?: string | null; workEndedAt?: string | null } | null;
  request?: {
    id: string;
    title: string;
    skillCategory?: string;
    location: string | null;
    latitude?: number | null;
    longitude?: number | null;
    deliveryMode?: "ONSITE" | "REMOTE" | "EITHER";
    createdAt?: string;
    preferredStartAt?: string | null;
  };
  providerResponses?: unknown[];
};

type Props = { mode: Mode; refreshKey: number; onOpenJob: (requestId: string) => void };

const C = { ink: "#15251E", muted: "#66756D", primary: "#176B55", border: "#E1E8E3", soft: "#EAF4EE", danger: "#A12D2D" };
const STATUS: Record<string, string> = {
  OPEN: "Matching provider", PENDING: "Requested", MATCHING: "Matching provider",
  ASSESSMENT_PENDING: "Assessment", ESTIMATE_SUBMITTED: "Estimate submitted",
  ESTIMATE_REJECTED: "Estimate revision", ESTIMATE_APPROVED: "Estimate approved",
  IN_PROGRESS: "In progress", COMPLETION_PENDING: "Awaiting confirmation",
  COMPLETED: "Completed", CANCELLED: "Cancelled", DISPUTED: "Under review",
};

function dateLabel(value?: string | null) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
function timeLabel(value?: string | null) {
  if (!value) return "Time not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time not scheduled" : date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function JobActivitiesScreen({ mode, refreshKey, onOpenJob }: Props) {
  const [items, setItems] = useState<JobRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = mode === "provider"
        ? await apiRequest<JobRow[]>("/marketplace/my-jobs", { cache: "no-store" }, true)
        : await apiRequest<JobRow[]>("/marketplace/my-requests", { cache: "no-store" }, true);
      setItems([...result].sort((a, b) => {
        const aTime = Date.parse(a.createdAt ?? a.request?.createdAt ?? a.preferredStartAt ?? a.request?.preferredStartAt ?? "") || 0;
        const bTime = Date.parse(b.createdAt ?? b.request?.createdAt ?? b.preferredStartAt ?? b.request?.preferredStartAt ?? "") || 0;
        return bTime - aTime;
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load job activities.");
    } finally {
      setLoading(false);
    }
  }, [mode]);

  // Re-fetch every time the Activities tab is selected, including when the tab was already open.
  useEffect(() => { void load(); }, [load, refreshKey]);

  const rows = items.map((item) => {
    const request = item.request;
    const status = item.status === "CANCELLED" || item.jobEngagement?.status === "CANCELLED"
      ? "CANCELLED"
      : item.jobEngagement?.status ?? item.status;
    const eventTime = item.preferredStartAt ?? request?.preferredStartAt
      ?? item.jobEngagement?.providerEnRouteAt ?? item.jobEngagement?.providerArrivedAt
      ?? item.jobEngagement?.workStartedAt ?? item.jobEngagement?.workEndedAt
      ?? item.createdAt ?? request?.createdAt;
    return {
      id: request?.id ?? item.id,
      title: item.skillCategory ?? request?.skillCategory ?? "",
      location: (() => {
        const label = request?.location?.trim() || item.location?.trim();
        if (label) return label;
        const latitude = request?.latitude ?? item.latitude;
        const longitude = request?.longitude ?? item.longitude;
        const deliveryMode = request?.deliveryMode ?? item.deliveryMode;
        if (deliveryMode === "REMOTE") return "Remote service";
        if (latitude != null && longitude != null) {
          return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
        }
        return "Location unavailable";
      })(),
      dateTime: eventTime,
      status: STATUS[status] ?? status.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()),
    };
  });

  return (
    <View style={{ width: "100%", paddingTop: 14, paddingBottom: 24 }}>
      <Text style={{ color: C.ink, fontSize: 28, fontWeight: "900", letterSpacing: -0.7 }}>Activities</Text>
      {loading ? <ContentLoader variant="section" rows={4} /> : null}
      {!!error && <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 12, marginTop: 12 }}>{error}</Text>}
      {!loading && !error && rows.length === 0 ? (
        <View style={{ paddingVertical: 28, borderBottomWidth: 1, borderBottomColor: C.border }}>
          <Text style={{ color: C.ink, fontSize: 16, fontWeight: "800" }}>No jobs yet</Text>
          <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>Your service requests and selected jobs will appear here.</Text>
        </View>
      ) : null}
      {rows.map((job) => {
        const isCancelled = /cancelled/i.test(job.status);
        const isCompleted = /completed/i.test(job.status);
        const isInProgress = /in progress/i.test(job.status);
        const statusColor = isCancelled ? "#C62828" : isCompleted ? "#16834A" : isInProgress ? "#C56A12" : C.primary;
        const statusBg = isCancelled ? "#FDECEC" : isCompleted ? "#E8F5EC" : isInProgress ? "#FFF3E0" : C.soft;
        return (
          <Pressable key={job.id} accessibilityRole="button" accessibilityLabel={`${job.title}, ${job.location ?? "Location unavailable"}, ${job.status}. Open job details.`}
            onPress={() => onOpenJob(job.id)}
            style={{ paddingVertical: 17, borderBottomWidth: 1, borderBottomColor: C.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <View style={{ flex: 1 }}><Text numberOfLines={2} style={{ color: C.ink, fontSize: 16, lineHeight: 21, fontWeight: "800" }}>{job.title}</Text></View>
              <View style={{ backgroundColor: statusBg, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 4 }}>
                <Text style={{ color: statusColor, fontSize: 10, fontWeight: "800" }}>{job.status}</Text>
              </View>
            </View>
            <View style={{ marginTop: 12, gap: 9 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ width: 18, color: C.muted, fontSize: 14 }}>⌖</Text>
                <Text numberOfLines={2} style={{ color: C.muted, fontSize: 12, flex: 1 }}>{job.location || "Location not provided"}</Text>
              </View>
              <View style={{ flexDirection: "row", gap: 22 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <Text style={{ color: C.muted, fontSize: 12 }}>▦</Text>
                  <Text style={{ color: C.muted, fontSize: 12 }}>{dateLabel(job.dateTime)}</Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <Text style={{ color: C.muted, fontSize: 12 }}>◷</Text>
                  <Text style={{ color: C.muted, fontSize: 12 }}>{timeLabel(job.dateTime)}</Text>
                </View>
              </View>
            </View>
            <Text style={{ color: C.primary, fontSize: 11, fontWeight: "800", marginTop: 13 }}>View job details  →</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
