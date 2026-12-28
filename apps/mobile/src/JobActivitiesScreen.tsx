import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { designSystem } from "./design-system";
import { Text } from "./Typography";
import { Pressable, View } from "react-native";
import { ContentLoader } from "./ContentLoader";
import { apiRequest } from "./api";

type Mode = "seeker" | "provider";
type RecordRow = {
  id: string; title?: string; skillCategory?: string; location?: string | null;
  pickupLocation?: string | null; destinationLocation?: string | null;
  tripDistanceKm?: string | number | null; latitude?: number | null; longitude?: number | null;
  deliveryMode?: "ONSITE" | "REMOTE" | "EITHER"; status: string; createdAt?: string;
  preferredStartAt?: string | null;
  jobEngagement?: { status?: string; providerEnRouteAt?: string | null; providerArrivedAt?: string | null;
    workStartedAt?: string | null; workEndedAt?: string | null; tripDistanceKm?: string | number | null;
    estimatedTotal?: string | number | null } | null;
  request?: { id: string; title?: string; skillCategory?: string; location?: string | null;
    pickupLocation?: string | null; destinationLocation?: string | null; tripDistanceKm?: string | number | null;
    latitude?: number | null; longitude?: number | null; deliveryMode?: "ONSITE" | "REMOTE" | "EITHER";
    createdAt?: string; preferredStartAt?: string | null; status?: string };
};
type ActivityPage = { items: RecordRow[]; nextCursor: string | null };
type JobRow = { id: string; title: string; location: string; tripSummary: string | null; dateTime?: string | null; status: string; rawStatus: string };
type Props = { mode: Mode; refreshKey: number; onOpenJob: (requestId: string) => void };
const C = { ink: designSystem.colors.ink, muted: designSystem.colors.muted, primary: designSystem.colors.primary, border: designSystem.colors.border, danger: designSystem.colors.danger };
const STATUS: Record<string, string> = {
  OPEN: "Matching Service Provider", PENDING: "Requested", MATCHING: "Matching Service Provider",
  ASSESSMENT_PENDING: "Assessment", ESTIMATE_SUBMITTED: "Estimate submitted",
  ESTIMATE_REJECTED: "Estimate revision", ESTIMATE_APPROVED: "Estimate approved",
  IN_PROGRESS: "In progress", COMPLETION_PENDING: "Awaiting confirmation",
  COMPLETED: "Completed", CANCELLED: "Cancelled", DISPUTED: "Under review",
};
const dateLabel = (value?: string | null) => {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const timeLabel = (value?: string | null) => {
  if (!value) return "Time not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time not scheduled" : date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
};
// Keep the visible list in the same stable creation-time order used by the
// cursor-paginated API. preferredStartAt remains a display field, not a paging key.
const sortActivityItems = (items: RecordRow[]) => [...items].sort((a, b) => {
  const createdAtA = Date.parse(a.createdAt ?? a.request?.createdAt ?? "") || 0;
  const createdAtB = Date.parse(b.createdAt ?? b.request?.createdAt ?? "") || 0;
  return createdAtB - createdAtA || b.id.localeCompare(a.id);
});
function ActivityMetaIcon({ name }: { name: "location" | "date" | "time" | "chevron" }) {
  const stroke = { borderColor: C.muted, borderWidth: 1.4 } as const;
  if (name === "location") return <View style={{ width: 18, height: 18, alignItems: "center", justifyContent: "center" }}><View style={{ width: 11, height: 11, borderRadius: 7, borderBottomRightRadius: 2, transform: [{ rotate: "45deg" }], ...stroke, alignItems: "center", justifyContent: "center" }}><View style={{ width: 3, height: 3, borderRadius: 2, backgroundColor: C.muted }} /></View></View>;
  if (name === "date") return <View style={{ width: 14, height: 13, borderRadius: 2, ...stroke, overflow: "hidden" }}><View style={{ height: 3, borderBottomWidth: 1.2, borderBottomColor: C.muted, flexDirection: "row", justifyContent: "space-evenly" }}><View style={{ width: 1.2, height: 3, backgroundColor: C.muted }} /><View style={{ width: 1.2, height: 3, backgroundColor: C.muted }} /></View><View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", padding: 2, gap: 2 }}>{[0,1,2,3].map((cell) => <View key={cell} style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: C.muted }} />)}</View></View>;
  if (name === "time") return <View style={{ width: 14, height: 14, borderRadius: 7, ...stroke, alignItems: "center", justifyContent: "center" }}><View style={{ position: "absolute", width: 1.2, height: 4, backgroundColor: C.muted, top: 2.5 }} /><View style={{ position: "absolute", width: 3.5, height: 1.2, backgroundColor: C.muted, top: 6, left: 6.2, transform: [{ rotate: "25deg" }] }} /></View>;
  return <View style={{ width: 7, height: 7, borderRightWidth: 1.5, borderTopWidth: 1.5, borderColor: C.primary, transform: [{ rotate: "45deg" }] }} />;
}
export function JobActivitiesScreen({ mode, refreshKey, onOpenJob }: Props) {
  const [items, setItems] = useState<RecordRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState("");
  const [error, setError] = useState("");
  const [activityTab, setActivityTab] = useState<"upcoming" | "past">("past");
  const loadVersion = useRef(0);
  const loadedEndpoint = useRef<string | null>(null);
  const loadMoreInFlightRef = useRef<number | null>(null);
  const activityEndpoint = mode === "provider" ? "/marketplace/my-jobs/activities" : "/marketplace/my-requests/activities";
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    loadMoreInFlightRef.current = null;
    setLoadingMore(false);
    if (loadedEndpoint.current !== activityEndpoint) setLoading(true);
    setError(""); setLoadMoreError(""); setNextCursor(null);
    try {
      const result = await apiRequest<ActivityPage>(activityEndpoint, { cache: "no-store" }, true);
      if (version !== loadVersion.current) return;
      setItems(sortActivityItems(result.items));
      loadedEndpoint.current = activityEndpoint;
      setNextCursor(result.nextCursor);
    } catch (cause) {
      if (version === loadVersion.current) setError(cause instanceof Error ? cause.message : "Could not load job activities.");
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [activityEndpoint]);
  const loadMore = useCallback(async () => {
    if (!nextCursor) return;
    const version = loadVersion.current;
    if (loadMoreInFlightRef.current === version) return;
    loadMoreInFlightRef.current = version;
    setLoadingMore(true); setLoadMoreError("");
    try {
      const result = await apiRequest<ActivityPage>(`${activityEndpoint}?cursor=${encodeURIComponent(nextCursor)}`, { cache: "no-store" }, true);
      if (version !== loadVersion.current) return;
      setItems((current) => {
        const byId = new Map(current.map((item) => [item.id, item]));
        for (const item of result.items) byId.set(item.id, item);
        return sortActivityItems([...byId.values()]);
      });
      setNextCursor(result.nextCursor);
    } catch (cause) {
      if (version === loadVersion.current) setLoadMoreError(cause instanceof Error ? cause.message : "Could not load more activities.");
    } finally {
      if (loadMoreInFlightRef.current === version) loadMoreInFlightRef.current = null;
      if (version === loadVersion.current) setLoadingMore(false);
    }
  }, [activityEndpoint, nextCursor]);
  useEffect(() => {
    void load();
    return () => { loadVersion.current += 1; };
  }, [load, refreshKey]);
  useEffect(() => { setActivityTab("past"); }, [refreshKey]);

  const rows = useMemo<JobRow[]>(() => items.map((item) => {
    const request = item.request;
    const skill = item.skillCategory ?? request?.skillCategory ?? "";
    const rawStatus = item.status === "CANCELLED" || request?.status === "CANCELLED" || item.jobEngagement?.status === "CANCELLED"
      ? "CANCELLED" : item.jobEngagement?.status ?? item.status;
    const eventTime = item.preferredStartAt ?? request?.preferredStartAt ?? item.jobEngagement?.providerEnRouteAt
      ?? item.jobEngagement?.providerArrivedAt ?? item.jobEngagement?.workStartedAt ?? item.jobEngagement?.workEndedAt
      ?? item.createdAt ?? request?.createdAt ?? null;
    const pickup = request?.pickupLocation?.trim() || item.pickupLocation?.trim();
    const destination = request?.destinationLocation?.trim() || item.destinationLocation?.trim() || request?.location || item.location;
    const latitude = request?.latitude ?? item.latitude, longitude = request?.longitude ?? item.longitude;
    let location = request?.location?.trim() || item.location?.trim() || "";
    if (skill.trim().toLowerCase() === "driving") location = `Pickup: ${pickup || "Unavailable"} · Destination: ${destination || "Unavailable"}`;
    else if (!location && (request?.deliveryMode ?? item.deliveryMode) === "REMOTE") location = "Remote service";
    else if (!location && latitude != null && longitude != null) location = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
    if (!location) location = "Location unavailable";
    const distance = request?.tripDistanceKm ?? item.tripDistanceKm ?? item.jobEngagement?.tripDistanceKm;
    const fare = item.jobEngagement?.estimatedTotal;
    const tripSummary = skill.trim().toLowerCase() === "driving"
      ? `${distance == null ? "Distance unavailable" : `${Number(distance).toFixed(2)} km`}${fare == null ? " · Fare pending" : ` · Trip fare R ${Number(fare).toFixed(2)}`}` : null;
    return { id: request?.id ?? item.id, title: skill || request?.title || item.title || "Service request", location, tripSummary, dateTime: eventTime, rawStatus,
      status: skill.trim().toLowerCase() === "driving" && rawStatus === "ESTIMATE_APPROVED" ? "Trip fare agreed" : STATUS[rawStatus] ?? rawStatus.replaceAll("_"," ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()) };
  }), [items]);
  const upcomingRows = rows.filter((job) => job.rawStatus !== "COMPLETED" && job.rawStatus !== "CANCELLED");
  const pastRows = rows.filter((job) => job.rawStatus === "COMPLETED" || job.rawStatus === "CANCELLED");
  const visibleRows = activityTab === "upcoming" ? upcomingRows : pastRows;

  return <View style={{ width: "100%", paddingTop: 14, paddingBottom: 24, backgroundColor: "#FFFFFF" }}>
    <View style={{ paddingBottom: 18 }}>
      <Text style={{ color: C.ink, fontSize: 29, fontWeight: "900", letterSpacing: -0.8 }}>Activities</Text>
      <Text style={{ color: C.muted, fontSize: 12, marginTop: 5 }}>{mode === "provider" ? "Your accepted jobs and service history" : "Your service requests and history"}</Text>
    </View>
    <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: C.border, marginBottom: 2 }}>
      {(["past","upcoming"] as const).map((tab) => {
        const selected = activityTab === tab, count = tab === "upcoming" ? upcomingRows.length : pastRows.length;
        return <Pressable key={tab} accessibilityRole="tab" accessibilityLabel={tab === "past" ? "Past activities" : `Upcoming activities, ${count}`} accessibilityState={{ selected }} onPress={() => setActivityTab(tab)} style={{ flex: 1, alignItems: "center", justifyContent: "center", minHeight: 48, paddingVertical: 13, borderBottomWidth: selected ? 2 : 0, borderBottomColor: C.primary }}>
          <Text style={{ color: selected ? C.ink : C.muted, fontSize: 13, fontWeight: selected ? "900" : "700" }}>{tab === "past" ? "Past" : `Upcoming${count ? `  ${count}` : ""}`}</Text>
        </Pressable>;
      })}
    </View>
    {loading ? <ContentLoader variant="section" rows={4} /> : null}
    {error ? <View style={{ paddingVertical: 14 }}><Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 12 }}>{error}</Text><Pressable accessibilityRole="button" accessibilityLabel="Retry loading activities" onPress={() => void load()} style={{ alignSelf: "flex-start", minHeight: 48, justifyContent: "center", paddingHorizontal: 8 }}><Text style={{ color: C.primary, fontSize: 13, fontWeight: "700" }}>Try again</Text></Pressable></View> : null}
    {!loading && !error && visibleRows.length === 0 ? <View style={{ paddingVertical: 34, borderBottomWidth: 1, borderBottomColor: C.border }}>
      <Text style={{ color: C.ink, fontSize: 16, fontWeight: "800" }}>{activityTab === "upcoming" ? "Nothing upcoming" : "No past activities"}</Text>
      <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>{activityTab === "upcoming" ? "New requests and active services will appear here." : "Completed and cancelled services will appear here."}</Text>
    </View> : null}
    {!loading && (!error || items.length > 0) ? visibleRows.map((job) => {
      const isCancelled = job.rawStatus === "CANCELLED", isCompleted = job.rawStatus === "COMPLETED", isInProgress = job.rawStatus === "IN_PROGRESS";
      const statusColor = isCancelled ? "#C62828" : isCompleted ? "#16834A" : isInProgress ? "#C56A12" : C.primary;
      return <Pressable key={job.id} accessibilityRole="button" accessibilityLabel={`${job.title}, ${job.location}, ${job.status}. View details.`} onPress={() => onOpenJob(job.id)} style={{ paddingVertical: 17, borderBottomWidth: 1, borderBottomColor: C.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <Text numberOfLines={2} style={{ flex: 1, color: C.ink, fontSize: 16, lineHeight: 21, fontWeight: "800" }}>{job.title}</Text>
          <Text style={{ color: statusColor, fontSize: 11, fontWeight: "800" }}>{job.status}</Text>
        </View>
        <View style={{ marginTop: 10, gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><ActivityMetaIcon name="location" /><Text numberOfLines={2} style={{ color: C.muted, fontSize: 12, flex: 1 }}>{job.location}</Text></View>
          {job.tripSummary ? <Text style={{ color: C.primary, fontSize: 11, fontWeight: "800", marginLeft: 26 }}>{job.tripSummary}</Text> : null}
          <View style={{ flexDirection: "row", gap: 20 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}><ActivityMetaIcon name="date" /><Text style={{ color: C.muted, fontSize: 12 }}>{dateLabel(job.dateTime)}</Text></View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}><ActivityMetaIcon name="time" /><Text style={{ color: C.muted, fontSize: 12 }}>{timeLabel(job.dateTime)}</Text></View>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, marginTop: 12 }}><Text style={{ color: C.primary, fontSize: 12, fontWeight: "800" }}>View details</Text><ActivityMetaIcon name="chevron" /></View>
      </Pressable>;
    }) : null}
    {!loading && !error && loadMoreError ? <View style={{ paddingVertical: 12 }}>
      <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 12 }}>{loadMoreError}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Retry loading more activities" disabled={loadingMore} onPress={() => void loadMore()} style={{ minHeight: 48, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: 8 }}><Text style={{ color: C.primary, fontSize: 13, fontWeight: "800" }}>Try again</Text></Pressable>
    </View> : null}
    {!loading && !error && nextCursor ? <Pressable accessibilityRole="button" accessibilityLabel={loadingMore ? "Loading more activities" : "Load more activities"} accessibilityState={{ disabled: loadingMore, busy: loadingMore }} disabled={loadingMore} onPress={() => void loadMore()} style={{ alignItems: "center", justifyContent: "center", minHeight: 48, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: C.border }}>
      <Text style={{ color: C.primary, fontSize: 13, fontWeight: "800" }}>{loadingMore ? "Loading more…" : loadMoreError ? "Try loading more" : "Load more activities"}</Text>
    </Pressable> : null}
  </View>;
}
