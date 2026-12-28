import { useCallback, useEffect, useState } from "react";
import { designSystem } from "./design-system";
import { Text } from "./Typography";
import { ContentLoader } from "./ContentLoader";
import { Pressable, View } from "react-native";
import { apiRequest } from "./api";

type ProviderOffer = {
  id: string; requestId: string; createdAt: string;
  hourlyRateAtOffer: string | number | null;
  perKilometreRateAtOffer?: string | number | null;
  assessmentFeeAtOffer: string | number | null;
  assessmentRequiredAtOffer: boolean;
  request: { id: string; title: string; skillCategory: string; location: string | null; pickupLocation?: string | null; destinationLocation?: string | null; tripDistanceKm?: string | number | null };
};

type ProviderJob = {
  id: string;
  status: string;
  estimatedHours: string | number | null;
  estimatedTotal: string | number | null;
  perKilometreRate?: string | number | null;
  tripDistanceKm?: string | number | null;
  request: {
    id: string;
    title: string;
    skillCategory: string;
    location: string | null;
    pickupLocation?: string | null;
    destinationLocation?: string | null;
  };
};

type Props = {
  onOpenJob: (requestId: string) => void;
};

const ACTIVE_STATUSES = new Set([
  "ASSESSMENT_PENDING",
  "ESTIMATE_SUBMITTED",
  "ESTIMATE_REJECTED",
  "ESTIMATE_APPROVED",
  "IN_PROGRESS",
  "COMPLETION_PENDING",
  "DISPUTED",
]);

const STAGE_LABELS: Record<string, string> = {
  ASSESSMENT_PENDING: "Assessment required",
  ESTIMATE_SUBMITTED: "Estimate awaiting Customer review",
  ESTIMATE_REJECTED: "Estimate revision required",
  ESTIMATE_APPROVED: "Ready to start work",
  IN_PROGRESS: "Work in progress",
  COMPLETION_PENDING: "Completion awaiting review",
  DISPUTED: "Under dispute review",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

const C = {
  ink: designSystem.colors.ink,
  muted: designSystem.colors.muted,
  primary: designSystem.colors.primary,
  border: designSystem.colors.border,
  soft: designSystem.colors.soft,
  background: designSystem.colors.surface,
  warning: designSystem.colors.warning,
  warningInk: designSystem.colors.warningInk,
  danger: designSystem.colors.danger,
};

export function ProviderActivitiesScreen({ onOpenJob }: Props) {
  const [jobs, setJobs] = useState<ProviderJob[]>([]);
  const [offers, setOffers] = useState<ProviderOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const loadJobs = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const [result, pendingOffers] = await Promise.all([
        apiRequest<ProviderJob[]>("/marketplace/my-jobs", {}, true),
        apiRequest<ProviderOffer[]>("/marketplace/my-offers", {}, true),
      ]);
      setJobs(result);
      setOffers(pendingOffers);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your selected services.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const activeCount = jobs.filter((job) => ACTIVE_STATUSES.has(job.status)).length;

  return (
    <View style={{ width: "100%", paddingTop: 12, paddingBottom: 24 }}>
      <Text style={{ color: C.muted, fontSize: 10, fontWeight: "900", letterSpacing: 1.4 }}>SERVICE PROVIDER ACTIVITIES</Text>
      <Text style={{ color: C.ink, fontSize: 30, lineHeight: 36, fontWeight: "900", marginTop: 8 }}>Your selected services</Text>
      <Text style={{ color: C.muted, fontSize: 13, lineHeight: 20, marginTop: 7 }}>
        Every service selected by a Customer stays in your activity history until it is completed or cancelled. Closing its workspace does not cancel the service.
      </Text>

      <View style={{ backgroundColor: C.soft, borderRadius: 15, padding: 15, marginTop: 18 }}>
        <Text style={{ color: C.primary, fontSize: 11, fontWeight: "900", letterSpacing: 0.7 }}>ACTIVE SERVICES</Text>
        <Text style={{ color: C.ink, fontSize: 28, fontWeight: "900", marginTop: 4 }}>{activeCount}</Text>
        <Text style={{ color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 2 }}>
          {activeCount === 1 ? "Service needs your attention or is in progress." : "Services need your attention or are in progress."}
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={refreshing ? "Refreshing provider activities" : "Refresh provider activities"}
        accessibilityHint="Reloads your selected services and pending offers"
        onPress={() => void loadJobs(true)}
        disabled={loading || refreshing}
        style={{ alignSelf: "flex-start", borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingHorizontal: 15, minHeight: 48, justifyContent: "center", marginTop: 16, opacity: loading || refreshing ? 0.6 : 1 }}
      >
        <Text style={{ color: C.primary, fontSize: 12, fontWeight: "800" }}>{refreshing ? "Refreshing..." : "Refresh activities"}</Text>
      </Pressable>

      {loading ? <ContentLoader variant="section" rows={4} /> : null}
      {error ? (
        <View style={{ marginTop: 16 }}>
          <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 12, lineHeight: 18 }}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading provider activities"
            onPress={() => void loadJobs(true)}
            disabled={refreshing}
            style={{ alignSelf: "flex-start", minHeight: 48, justifyContent: "center", paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: C.border, marginTop: 8, opacity: refreshing ? 0.6 : 1 }}
          >
            <Text style={{ color: C.primary, fontSize: 13, fontWeight: "800" }}>{refreshing ? "Retrying..." : "Try again"}</Text>
          </Pressable>
        </View>
      ) : null}

      {!loading && offers.length > 0 ? (
        <View style={{ marginTop: 22 }}>
          <Text style={{ color: C.ink, fontSize: 18, fontWeight: "900" }}>Offers awaiting Customer decision</Text>
          <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 5 }}>Your offers use the pricing saved for each skill.</Text>
          {offers.map((offer) => (
            <View key={offer.id} style={{ backgroundColor: C.background, borderWidth: 1, borderColor: "#B8DCC7", borderRadius: 16, padding: 16, marginTop: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <Text style={{ color: C.ink, fontSize: 15, lineHeight: 20, fontWeight: "900", flex: 1 }}>{offer.request.title}</Text>
                <View style={{ backgroundColor: C.soft, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 6 }}><Text style={{ color: C.primary, fontSize: 9, fontWeight: "900" }}>AWAITING REVIEW</Text></View>
              </View>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 7 }}>{offer.request.skillCategory}</Text>
              {offer.request.skillCategory.trim().toLocaleLowerCase() === "driving" ? <>
                <Text style={{ color: C.ink, fontSize: 14, fontWeight: "800", marginTop: 10 }}>R {Number(offer.perKilometreRateAtOffer ?? 0).toFixed(2)} / km</Text>
                <Text style={{ color: C.muted, fontSize: 11, marginTop: 5 }}>Trip: {Number(offer.request.tripDistanceKm ?? 0).toFixed(2)} km · Fare: R {(Number(offer.perKilometreRateAtOffer ?? 0) * Number(offer.request.tripDistanceKm ?? 0)).toFixed(2)}</Text>
                <Text style={{ color: C.muted, fontSize: 11, marginTop: 5 }}>Pickup: {offer.request.pickupLocation || "Unavailable"}</Text>
                <Text style={{ color: C.muted, fontSize: 11, marginTop: 5 }}>Destination: {offer.request.destinationLocation || offer.request.location || "Unavailable"}</Text>
              </> : <>
                <Text style={{ color: C.ink, fontSize: 14, fontWeight: "800", marginTop: 10 }}>R {Number(offer.hourlyRateAtOffer ?? 0).toFixed(2)} / hour</Text>
                <Text style={{ color: C.muted, fontSize: 11, marginTop: 5 }}>Assessment included · no call-out or assessment fee</Text>
                {offer.request.location ? <Text style={{ color: C.muted, fontSize: 11, marginTop: 5 }}>Location: {offer.request.location}</Text> : null}
              </>}
              <Text style={{ color: C.muted, fontSize: 10, marginTop: 9 }}>Sent {new Date(offer.createdAt).toLocaleString()}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {!loading && jobs.length === 0 && offers.length === 0 && !error ? (
        <View style={{ borderWidth: 1, borderColor: C.border, borderRadius: 16, padding: 17, marginTop: 18, backgroundColor: C.background }}>
          <Text style={{ color: C.ink, fontSize: 15, fontWeight: "800" }}>No selected services yet</Text>
          <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>When a Customer selects your offer, the service will appear here automatically.</Text>
        </View>
      ) : null}

      {jobs.map((job) => {
        const active = ACTIVE_STATUSES.has(job.status);
        const stage = STAGE_LABELS[job.status] ?? job.status.replaceAll("_", " ");
        const isDrivingJob = job.request.skillCategory.trim().toLocaleLowerCase() === "driving";
        const assessmentStage = !isDrivingJob && ["ASSESSMENT_PENDING", "ESTIMATE_REJECTED"].includes(job.status);
        return (
          <View key={job.id} style={{ backgroundColor: C.background, borderWidth: 1, borderColor: active ? "#B8DCC7" : C.border, borderRadius: 16, padding: 16, marginTop: 13 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <Text style={{ color: C.ink, fontSize: 15, lineHeight: 20, fontWeight: "900", flex: 1 }}>{job.request.title}</Text>
              <View style={{ backgroundColor: active ? C.soft : C.warning, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 6 }}>
                <Text style={{ color: active ? C.primary : C.warningInk, fontSize: 9, fontWeight: "900" }}>{active ? "ACTIVE" : job.status}</Text>
              </View>
            </View>
            <Text style={{ color: active ? C.primary : C.muted, fontSize: 12, fontWeight: "800", marginTop: 8 }}>{isDrivingJob && job.status === "ESTIMATE_APPROVED" ? "Trip fare agreed · awaiting pickup" : stage}</Text>
            {isDrivingJob ? <>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 6 }}>Pickup: {job.request.pickupLocation || "Unavailable"}</Text>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>Destination: {job.request.destinationLocation || job.request.location || "Unavailable"}</Text>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>Trip: {Number(job.tripDistanceKm ?? 0).toFixed(2)} km at R {Number(job.perKilometreRate ?? 0).toFixed(2)}/km</Text>
              {job.estimatedTotal != null ? <Text style={{ color: C.primary, fontSize: 13, fontWeight: "900", marginTop: 5 }}>Trip fare: R {Number(job.estimatedTotal).toFixed(2)}</Text> : null}
            </> : <>
              {job.request.location ? <Text style={{ color: C.muted, fontSize: 11, marginTop: 6 }}>Location: {job.request.location}</Text> : null}
              {job.estimatedHours != null ? <Text style={{ color: C.muted, fontSize: 11, marginTop: 5 }}>Estimated hours: {Number(job.estimatedHours).toFixed(2)}</Text> : null}
              {job.estimatedTotal != null ? <Text style={{ color: C.muted, fontSize: 11, marginTop: 5 }}>Estimate: R {Number(job.estimatedTotal).toFixed(2)}</Text> : null}
            </>}
            {active ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={assessmentStage ? "Continue assessment" : isDrivingJob ? "Continue driving trip" : "Continue service"}
                accessibilityHint="Opens the active request."
                onPress={() => onOpenJob(job.request.id)}
                style={{ backgroundColor: C.primary, borderRadius: 999, minHeight: 50, alignItems: "center", justifyContent: "center", marginTop: 14 }}
              >
                <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "900" }}>{assessmentStage ? "Continue assessment" : isDrivingJob ? "Continue trip" : "Continue service"}</Text>
              </Pressable>
            ) : (
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 12 }}>This service is no longer active.</Text>
            )}
          </View>
        );
      })}
    </View>
  );
}
