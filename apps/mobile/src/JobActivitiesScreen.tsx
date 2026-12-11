import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ContentLoader } from "./ContentLoader";
import { apiRequest } from "./api";

type Mode = "seeker" | "provider";
type JobRow = {
  id: string;
  tripSummary?: string | null;
  title: string;
  skillCategory?: string;
  location: string | null;
  pickupLocation?: string | null;
  destinationLocation?: string | null;
  tripDistanceKm?: string | number | null;
  latitude?: number | null;
  longitude?: number | null;
  deliveryMode?: "ONSITE" | "REMOTE" | "EITHER";
  status: string;
  createdAt?: string;
  preferredStartAt?: string | null;
  jobEngagement?: { status?: string; providerEnRouteAt?: string | null; providerArrivedAt?: string | null; workStartedAt?: string | null; workEndedAt?: string | null; perKilometreRate?: string | number | null; tripDistanceKm?: string | number | null; estimatedTotal?: string | number | null } | null;
  request?: {
    id: string;
    title: string;
    skillCategory?: string;
    location: string | null;
    pickupLocation?: string | null;
    destinationLocation?: string | null;
    tripDistanceKm?: string | number | null;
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


type ActivityIconName = "location" | "date" | "time" | "chevron";

function ActivityMetaIcon({ name }: { name: ActivityIconName }) {
  const stroke = { borderColor: C.muted, borderWidth: 1.4 } as const;

  if (name === "location") {
    return (
      <View style={{ width: 18, height: 18, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 11, height: 11, borderRadius: 7, borderBottomRightRadius: 2, transform: [{ rotate: "45deg" }], ...stroke, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 3, height: 3, borderRadius: 2, backgroundColor: C.muted }} />
        </View>
      </View>
    );
  }

  if (name === "date") {
    return (
      <View style={{ width: 14, height: 13, borderRadius: 2, ...stroke, overflow: "hidden" }}>
        <View style={{ height: 3, borderBottomWidth: 1.2, borderBottomColor: C.muted, flexDirection: "row", justifyContent: "space-evenly" }}>
          <View style={{ width: 1.2, height: 3, backgroundColor: C.muted }} />
          <View style={{ width: 1.2, height: 3, backgroundColor: C.muted }} />
        </View>
        <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", padding: 2, gap: 2 }}>
          {[0, 1, 2, 3].map((cell) => <View key={cell} style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: C.muted, opacity: 0.75 }} />)}
        </View>
      </View>
    );
  }

  if (name === "time") {
    return (
      <View style={{ width: 14, height: 14, borderRadius: 7, ...stroke, alignItems: "center", justifyContent: "center" }}>
        <View style={{ position: "absolute", width: 1.2, height: 4, backgroundColor: C.muted, top: 2.5 }} />
        <View style={{ position: "absolute", width: 3.5, height: 1.2, backgroundColor: C.muted, top: 6, left: 6.2, transform: [{ rotate: "25deg" }] }} />
      </View>
    );
  }

  return <View style={{ width: 7, height: 7, borderRightWidth: 1.5, borderTopWidth: 1.5, borderColor: C.primary, transform: [{ rotate: "45deg" }] }} />;
}

export function JobActivitiesScreen({ mode, refreshKey, onOpenJob }: Props) {
  const [items, setItems] = useState<JobRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activityTab, setActivityTab] = useState<"upcoming" | "past">("upcoming");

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
        const skill = item.skillCategory ?? request?.skillCategory ?? "";
        const pickup = request?.pickupLocation?.trim() || item.pickupLocation?.trim();
        const destination = request?.destinationLocation?.trim() || item.destinationLocation?.trim();
        if (skill.trim().toLocaleLowerCase() === "driving") {
          return `Pickup: ${pickup || "Unavailable"} · Destination: ${destination || request?.location || item.location || "Unavailable"}`;
        }
        const label = request?.location?.trim() || item.location?.trim();
        if (label) return label;
        const latitude = request?.latitude ?? item.latitude;
        const longitude = request?.longitude ?? item.longitude;
        const deliveryMode = request?.deliveryMode ?? item.deliveryMode;
        if (deliveryMode === "REMOTE") return "Remote service";
        if (latitude != null && longitude != null) return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
        return "Location unavailable";
      })(),
      tripSummary: (item.skillCategory ?? request?.skillCategory ?? "").trim().toLocaleLowerCase() === "driving"
        ? Number(request?.tripDistanceKm ?? item.tripDistanceKm ?? item.jobEngagement?.tripDistanceKm ?? 0).toFixed(2) + " km · " + (item.jobEngagement?.estimatedTotal == null ? "Awaiting Driver offer" : "Trip fare R " + Number(item.jobEngagement.estimatedTotal).toFixed(2))
        : null,
      dateTime: eventTime,
      status: (item.skillCategory ?? request?.skillCategory ?? "").trim().toLocaleLowerCase() === "driving" && status === "ESTIMATE_APPROVED"
        ? "Trip fare agreed"
        : STATUS[status] ?? status.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()),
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
        const pastStatuses = new Set(["COMPLETED", "CANCELLED"]);
  const upcomingRows = rows.filter((job) => !pastStatuses.has(
    items.find((item) => (item.request?.id ?? item.id) === job.id)?.jobEngagement?.status
      ?? items.find((item) => (item.request?.id ?? item.id) === job.id)?.status
      ?? "",
  ));
  const pastRows = rows.filter((job) => !upcomingRows.includes(job));
  const visibleRows = activityTab === "upcoming" ? upcomingRows : pastRows;

  return (
    <View style={{ width: "100%", paddingTop: 14, paddingBottom: 24, backgroundColor: "#FFFFFF" }}>
      <View style={{ paddingBottom: 18 }}>
        <Text style={{ color: C.ink, fontSize: 29, fontWeight: "900", letterSpacing: -0.8 }}>Activities</Text>
        <Text style={{ color: C.muted, fontSize: 12, marginTop: 5 }}>
          {mode === "provider" ? "Your accepted jobs and service history" : "Your service requests and history"}
        </Text>
      </View>

      <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: C.border, marginBottom: 2 }}>
        {(["upcoming", "past"] as const).map((tab) => {
          const selected = activityTab === tab;
          const count = tab === "upcoming" ? upcomingRows.length : pastRows.length;
          return (
            <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected }}
              onPress={() => setActivityTab(tab)}
              style={{ flex: 1, alignItems: "center", paddingVertical: 13, borderBottomWidth: selected ? 2 : 0, borderBottomColor: C.primary }}>
              <Text style={{ color: selected ? C.ink : C.muted, fontSize: 13, fontWeight: selected ? "900" : "700" }}>
                {tab === "upcoming" ? "Upcoming" : "Past"}{count ? `  ${count}` : ""}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {loading ? <ContentLoader variant="section" rows={4} /> : null}
      {!!error && <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 12, marginTop: 12 }}>{error}</Text>}
      {!loading && !error && visibleRows.length === 0 ? (
        <View style={{ paddingVertical: 34, borderBottomWidth: 1, borderBottomColor: C.border }}>
          <Text style={{ color: C.ink, fontSize: 16, fontWeight: "800" }}>
            {activityTab === "upcoming" ? "Nothing upcoming" : "No past activities"}
          </Text>
          <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
            {activityTab === "upcoming"
              ? "New requests and active services will appear here."
              : "Completed and cancelled services will appear here."}
          </Text>
        </View>
      ) : null}
      {visibleRows.map((job) => {
        const isCancelled = /cancelled/i.test(job.status);
        const isCompleted = /completed/i.test(job.status);
        const isInProgress = /in progress/i.test(job.status);
        const statusColor = isCancelled ? "#C62828" : isCompleted ? "#16834A" : isInProgress ? "#C56A12" : C.primary;
        return (
          <Pressable key={job.id} accessibilityRole="button" accessibilityLabel={`${job.title}, ${job.location ?? "Location unavailable"}, ${job.status}. View details.`}
            onPress={() => onOpenJob(job.id)}
            style={{ paddingVertical: 17, borderBottomWidth: 1, borderBottomColor: C.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <Text numberOfLines={2} style={{ flex: 1, color: C.ink, fontSize: 16, lineHeight: 21, fontWeight: "800" }}>{job.title}</Text>
              <Text style={{ color: statusColor, fontSize: 11, fontWeight: "800" }}>{job.status}</Text>
            </View>
            <View style={{ marginTop: 10, gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <ActivityMetaIcon name="location" />
                <Text numberOfLines={2} style={{ color: C.muted, fontSize: 12, flex: 1 }}>{job.location || "Location unavailable"}</Text>
              </View>
              {job.tripSummary ? <Text style={{ color: C.primary, fontSize: 11, fontWeight: "800", marginLeft: 26 }}>{job.tripSummary}</Text> : null}
              <View style={{ flexDirection: "row", gap: 20 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <ActivityMetaIcon name="date" />
                  <Text style={{ color: C.muted, fontSize: 12 }}>{dateLabel(job.dateTime)}</Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <ActivityMetaIcon name="time" />
                  <Text style={{ color: C.muted, fontSize: 12 }}>{timeLabel(job.dateTime)}</Text>
                </View>
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7, marginTop: 12 }}>
              <Text style={{ color: C.primary, fontSize: 12, fontWeight: "800" }}>View details</Text>
              <ActivityMetaIcon name="chevron" />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
