import { useCallback, useEffect, useRef, useState } from "react";
import { ContentLoader } from "./ContentLoader";
import type { ComponentProps, ReactNode } from "react";
import * as Notifications from "expo-notifications";
import * as ImagePicker from "expo-image-picker";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { File, UploadType } from "expo-file-system";
import * as Location from "expo-location";
import { resolveJobLocationLabel } from "./job-location-geocoding";
import { MapPinPicker } from "./MapPinPicker";
import { Alert, AppState, Linking, Platform } from "react-native";
import {
  ActivityIndicator, Image, type ImageSourcePropType, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text as NativeText, TextInput as NativeTextInput, View,
} from "react-native";
import { apiRequest, authenticatedImageSource } from "./api";
import { fetchMarketplaceData, readServiceChatCache, writeServiceChatCache } from "./marketplace-cache";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getInitialProviderLocation, startProviderLocationUpdates, stopProviderLocationUpdates } from "./provider-location";
import { skillDisplayNameForSeeker, canonicalSkillCategoryForSeekerQuery } from "./skill-display";
import { findNextUnratedCompletedRequest, shouldPreserveCompletedJourney } from "./seeker-journey-lifecycle.mjs";


function Text({ style, ...props }: ComponentProps<typeof NativeText>) {
  return <NativeText {...props} style={[{ fontFamily: "Inter" }, style]} />;
}

function TextInput({ style, ...props }: ComponentProps<typeof NativeTextInput>) {
  return <NativeTextInput {...props} style={[{ fontFamily: "Inter" }, style]} />;
}

function RequestSearchIcon({ color }: { color: string }) {
  return <View accessible={false} style={{ width: 18, height: 18, justifyContent: "center", marginRight: 8 }}>
    <View style={{ width: 11, height: 11, borderWidth: 1.8, borderColor: color, borderRadius: 6, marginTop: -3, marginLeft: 1 }} />
    <View style={{ position: "absolute", width: 7, height: 1.8, backgroundColor: color, right: 0, bottom: 2, transform: [{ rotate: "45deg" }], borderRadius: 1 }} />
  </View>;
}

function RequestLocationIcon({ color }: { color: string }) {
  return <View accessible={false} style={{ width: 17, height: 19, alignItems: "center", justifyContent: "center", marginRight: 10 }}>
    <View style={{ width: 13, height: 13, borderWidth: 1.7, borderColor: color, borderRadius: 8, borderBottomRightRadius: 2, transform: [{ rotate: "45deg" }], alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: color }} />
    </View>
  </View>;
}

function RequestHomeIcon({ color }: { color: string }) {
  return <View accessible={false} style={{ width: 18, height: 17, justifyContent: "flex-end", alignItems: "center", marginRight: 10 }}>
    <View style={{ position: "absolute", top: 1, width: 12, height: 12, borderTopWidth: 1.7, borderLeftWidth: 1.7, borderColor: color, transform: [{ rotate: "45deg" }] }} />
    <View style={{ width: 12, height: 9, borderWidth: 1.7, borderTopWidth: 0, borderColor: color, backgroundColor: "transparent", alignItems: "center" }}>
      <View style={{ width: 3, height: 6, borderWidth: 1, borderBottomWidth: 0, borderColor: color, marginTop: 3 }} />
    </View>
  </View>;
}

function RequestImageIcon({ kind, color }: { kind: "gallery" | "camera"; color: string }) {
  if (kind === "camera") {
    return (
      <View accessible={false} style={{ width: 19, height: 15, borderWidth: 1.7, borderColor: color, borderRadius: 4, alignItems: "center", justifyContent: "center" }}>
        <View style={{ position: "absolute", top: -4, left: 4, width: 7, height: 4, borderTopWidth: 1.7, borderLeftWidth: 1.7, borderRightWidth: 1.7, borderColor: color, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
        <View style={{ width: 7, height: 7, borderWidth: 1.7, borderColor: color, borderRadius: 4 }} />
      </View>
    );
  }
  return (
    <View accessible={false} style={{ width: 19, height: 16, borderWidth: 1.7, borderColor: color, borderRadius: 3, overflow: "hidden" }}>
      <View style={{ position: "absolute", top: 3, right: 3, width: 3, height: 3, borderRadius: 2, backgroundColor: color }} />
      <View style={{ position: "absolute", bottom: 2, left: 2, width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderBottomWidth: 6, borderLeftColor: "transparent", borderRightColor: "transparent", borderBottomColor: color }} />
      <View style={{ position: "absolute", bottom: 2, right: 1, width: 0, height: 0, borderLeftWidth: 4, borderRightWidth: 4, borderBottomWidth: 5, borderLeftColor: "transparent", borderRightColor: "transparent", borderBottomColor: color }} />
    </View>
  );
}

const DISMISSED_RATINGS_STORAGE_KEY = "anyskill.dismissed-rating-request-ids";

// datetime-local values are wall-clock values in the device's local timezone.
// Do not use toISOString() to initialise this field: it converts the time to UTC.
function formatLocalDateTimeInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-") + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function parseLocalDateTimeInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const hour = Number(hourText), minute = Number(minuteText);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day
    || date.getHours() !== hour || date.getMinutes() !== minute) return null;
  return date;
}
async function readDismissedRatingIds(): Promise<string[]> {
  try {
    const raw = Platform.OS === "web"
      ? globalThis.localStorage?.getItem(DISMISSED_RATINGS_STORAGE_KEY) ?? null
      : await SecureStore.getItemAsync(DISMISSED_RATINGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function persistDismissedRatingIds(ids: string[]): Promise<void> {
  try {
    const raw = JSON.stringify(ids);
    if (Platform.OS === "web") {
      globalThis.localStorage?.setItem(DISMISSED_RATINGS_STORAGE_KEY, raw);
      return Promise.resolve();
    }
    return SecureStore.setItemAsync(DISMISSED_RATINGS_STORAGE_KEY, raw);
  } catch (error) {
    return Promise.reject(error);
  }
}

function persistDismissedRatingIdOnWeb(requestId: string): void {
  if (Platform.OS !== "web" || !requestId) return;
  try {
    const raw = globalThis.localStorage?.getItem(DISMISSED_RATINGS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const ids = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    if (!ids.includes(requestId)) ids.push(requestId);
    globalThis.localStorage?.setItem(DISMISSED_RATINGS_STORAGE_KEY, JSON.stringify(ids));
  } catch (error) {
    console.warn("[AnySkill] Could not persist dismissed rating during page exit:", error);
  }
}

type Mode = "seeker" | "provider";
type PlaceSuggestion = { placeId: string; label: string };
type PlaceDetails = { placeId: string; label: string; latitude: number; longitude: number };
type SavedPaymentMethod = { id: string; provider: string; cardBrand: string | null; lastFour: string | null; status: string; isDefault: boolean; createdAt: string };
export type ProviderIncomingRequest = {
  id: string;
  imageAssets?: Array<{id:string;originalName:string;contentType:string;sizeBytes:number}>;
  title: string;
  skillCategory: string;
  description: string;
  imageUrls: string[];
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  pickupLocation?: string | null;
  pickupLatitude?: number | null;
  pickupLongitude?: number | null;
  destinationLocation?: string | null;
  destinationLatitude?: number | null;
  destinationLongitude?: number | null;
  tripDistanceKm?: string | number | null;
  deliveryMode: "ONSITE" | "REMOTE" | "EITHER";
  preferredStartAt: string | null;
  instructions: string | null;
  status: string;
  createdAt: string;
  seeker: { firstName: string; lastName: string; profilePhotoAssetId?: string | null; identityVerified: boolean; rating?: {overall:number;reviewCount:number;isRated:boolean} };
  providerLocation: { latitude: number; longitude: number } | null;
  distanceKm: number | null;
  alreadyResponded: boolean;
  myResponse: { id: string; status: string; hourlyRateAtOffer?: string | number | null; perKilometreRateAtOffer?: string | number | null } | null;
};
type JobAdjustment = { id: string; requestedHours: string | number; requestedAmount: string | number; reason: string; status: string; decisionNote: string | null };
type CompletionSubmission = { id: string; notes: string; evidenceUrls: string[]; evidenceAssets?: Array<{id:string;originalName:string;contentType:string;sizeBytes:number}>; status: string; reviewNote: string | null; submittedAt: string; reviewedAt: string | null };
type DisputeMessage = { id: string; author: { id: string }; body: string; createdAt: string; evidenceAssets?: Array<{id:string;originalName:string;contentType:string;sizeBytes:number}> };
type JobDispute = { id: string; status: string; reason: string; resolutionNote: string | null; resolvedAt: string | null; messages: DisputeMessage[] };
type JobEngagement = { id: string; responseId?: string | null; providerId?: string | null; paymentStatus?: string; paymentSimulatedAt?: string | null; providerPayoutStatus?: string; providerPayoutSimulatedAt?: string | null; assessmentDraftHours?: string | number | null; assessmentDraftNotes?: string | null; assessmentDraftUpdatedAt?: string | null; status: string; finalAmountDue?: string | number | null; finalApprovedAt?: string | null; review?: { id: string; skillRating: number; platformRating: number; comment: string | null } | null; seekerReview?: {id:string;rating:number;comment:string|null}|null; hourlyRate: string | number; perKilometreRate?: string | number | null; tripDistanceKm?: string | number | null; assessmentFee: string | number; assessmentRequired?: boolean; seekerArrivalConfirmedAt?: string | null; estimatedHours: string | number | null; estimatedTotal: string | number | null; estimateNotes: string | null; estimateDecisionNote: string | null; providerEnRouteAt?: string | null; providerArrivedAt?: string | null; assessmentStartedAt?: string | null; assessmentCompletedAt?: string | null; workStartedAt?: string | null; workAccumulatedMs?: number; workSegmentStartedAt?: string | null; workPausedAt?: string | null; workEndedAt?: string | null; serverNow?: string; adjustments: JobAdjustment[]; completionSubmissions: CompletionSubmission[]; disputes?: JobDispute[]; agreedWorkTotal?: number; approvedAdditionalAmount?: number; approvedAdditionalHours?: number };
export type ProviderJob = JobEngagement & {
  responseId: string;
  request: { id: string; title: string; skillCategory: string; description: string; location: string | null; latitude: number | null; longitude: number | null; pickupLocation?: string | null; pickupLatitude?: number | null; pickupLongitude?: number | null; destinationLocation?: string | null; destinationLatitude?: number | null; destinationLongitude?: number | null; tripDistanceKm?: string | number | null; instructions?: string | null; preferredStartAt?: string | null; deliveryMode?: string; };
  seeker?: { firstName: string; lastName: string; profilePhotoUrl: string | null; phone: string | null; identityVerified: boolean };
};
type ServiceChatMessage = { id: string; senderId: string; body: string; createdAt: string; isMine: boolean };
export type SeekerRequest = {
  id: string; title: string; skillCategory: string; description: string;
  deliveryMode: "ONSITE" | "REMOTE" | "EITHER"; location: string | null; latitude: number | null; longitude: number | null; pickupLocation?: string | null; pickupLatitude?: number | null; pickupLongitude?: number | null; destinationLocation?: string | null; destinationLatitude?: number | null; destinationLongitude?: number | null; tripDistanceKm?: string | number | null;
  status: string; createdAt: string; matchingStartedAt: string; preferredStartAt: string | null; scheduledAt?: string | null; matchingWave: number; matchingNextAt: string | null; matchingExhaustedAt: string | null; _count?: { matches: number }; jobEngagement: JobEngagement | null;
  providerResponses: Array<{
    id: string; providerId: string; status: string; message: string | null; createdAt: string;
    hourlyRateAtOffer: string | number | null; perKilometreRateAtOffer?: string | number | null; assessmentFeeAtOffer: string | number | null; assessmentRequiredAtOffer?: boolean;
    provider: { phone?: string | null; providerProfile: { publicName: string; hourlyRate: string | number | null; assessmentFee: string | number; skillCategories: string[]; serviceAreas: string[]; deliveryModes: string[]; isAvailable?: boolean; phone?: string | null; liveLatitude?: number | null; liveLongitude?: number | null; liveLocationUpdatedAt?: string | null; identityVerified?: boolean; vehicle?: { make: string | null; model: string | null; year: string | null; colour: string | null; registration: string | null; passengerCapacity: string | null } | null; experience?: string | null; distanceKm?: number | null; ratings?: {overall:number;overallReviewCount:number;overallIsRated:boolean;requestedSkill:number;requestedSkillReviewCount:number;requestedSkillIsRated:boolean} } | null } | null;
  }>;
};
type SeekerRequestUpdate = Omit<SeekerRequest, "jobEngagement" | "providerResponses"> & {
  jobEngagement: (Partial<JobEngagement> & Pick<JobEngagement, "id" | "status">) | null;
  providerResponses: Array<Omit<SeekerRequest["providerResponses"][number], "provider"> & {
    provider: {
      phone?: string | null;
      providerProfile: Partial<NonNullable<NonNullable<SeekerRequest["providerResponses"][number]["provider"]>["providerProfile"]>> | null;
    } | null;
  }>;
};
type SeekerJourneyScreen = {requestId:string;responseId:string;providerId:string|null;title:string;skillCategory:string;isCancelled:boolean;location:string|null;latitude:number|null;longitude:number|null;pickupLocation?:string|null;pickupLatitude?:number|null;pickupLongitude?:number|null;destinationLocation?:string|null;destinationLatitude?:number|null;destinationLongitude?:number|null;tripDistanceKm?:number|null;perKilometreRate?:number|null;deliveryMode:string;assessmentRequired:boolean;providerName:string;providerSkills:string[];vehicle?:{make:string|null;model:string|null;year:string|null;colour:string|null;registration:string|null;passengerCapacity:string|null}|null;phone:string|null;liveLatitude:number|null;liveLongitude:number|null;liveLocationUpdatedAt:string|null;providerEnRouteAt:string|null;providerArrivedAt:string|null;seekerArrivalConfirmedAt:string|null;assessmentStartedAt:string|null;assessmentCompletedAt:string|null;workStartedAt:string|null;workEndedAt:string|null;engagementStatus:string;paymentStatus:string;finalAmountDue:number|null;review:{id:string;skillRating:number;platformRating:number;comment:string|null}|null;seekerReview:{id:string;rating:number;comment:string|null}|null;estimatedTotal:number|null;estimatedHours:number|null;estimateNotes:string|null;hourlyRate:number|null;assessmentFee:number|null;completionSubmissions:CompletionSubmission[];disputes?:JobDispute[]};
function buildSeekerJourney(request?: SeekerRequest): SeekerJourneyScreen | null {
  if (!request?.jobEngagement) return null;
  const engagement = request.jobEngagement;
  const selectedOffer = request.providerResponses.find((offer) => offer.id === engagement.responseId)
    ?? request.providerResponses.find((offer) => offer.status === "SELECTED");
  const profile = selectedOffer?.provider?.providerProfile;
  return {
    requestId: request.id, responseId: selectedOffer?.id ?? engagement.responseId ?? "", providerId: engagement.providerId ?? selectedOffer?.providerId ?? null,
    title: request.title, skillCategory: request.skillCategory, isCancelled: request.status === "CANCELLED" || engagement.status === "CANCELLED", location: request.location, latitude: request.latitude, longitude: request.longitude,
    deliveryMode: request.deliveryMode, assessmentRequired: engagement.assessmentRequired !== false,
    providerName: profile?.publicName ?? "Your selected Service Provider", providerSkills: profile?.skillCategories ?? [], vehicle: profile?.vehicle ?? null,
    phone: selectedOffer?.provider?.phone ?? profile?.phone ?? null,
    liveLatitude: profile?.liveLatitude ?? null, liveLongitude: profile?.liveLongitude ?? null,
    liveLocationUpdatedAt: profile?.liveLocationUpdatedAt ?? null,
    providerEnRouteAt: engagement.providerEnRouteAt ?? null, providerArrivedAt: engagement.providerArrivedAt ?? null,
    seekerArrivalConfirmedAt: engagement.seekerArrivalConfirmedAt ?? null,
    assessmentStartedAt: engagement.assessmentStartedAt ?? null, assessmentCompletedAt: engagement.assessmentCompletedAt ?? null, workStartedAt: engagement.workStartedAt ?? null, workEndedAt: engagement.workEndedAt ?? null,
    completionSubmissions: engagement.completionSubmissions ?? [], disputes: engagement.disputes ?? [], engagementStatus: engagement.status ?? "ASSESSMENT_PENDING", paymentStatus: engagement.paymentStatus ?? "UNPAID", finalAmountDue: engagement.finalAmountDue == null ? null : Number(engagement.finalAmountDue), review: engagement.review ?? null, seekerReview: engagement.seekerReview ?? null,
    estimatedTotal: engagement.estimatedTotal == null ? null : Number(engagement.estimatedTotal),
    tripDistanceKm: engagement.tripDistanceKm == null ? null : Number(engagement.tripDistanceKm),
    perKilometreRate: engagement.perKilometreRate == null ? (selectedOffer?.perKilometreRateAtOffer == null ? null : Number(selectedOffer.perKilometreRateAtOffer)) : Number(engagement.perKilometreRate),
    pickupLocation: request.pickupLocation ?? null, pickupLatitude: request.pickupLatitude ?? null, pickupLongitude: request.pickupLongitude ?? null, destinationLocation: request.destinationLocation ?? null, destinationLatitude: request.destinationLatitude ?? request.latitude, destinationLongitude: request.destinationLongitude ?? request.longitude,
    estimatedHours: engagement.estimatedHours == null ? null : Number(engagement.estimatedHours),
    estimateNotes: engagement.estimateNotes ?? null,
    hourlyRate: selectedOffer?.hourlyRateAtOffer == null ? Number(engagement.hourlyRate) : Number(selectedOffer.hourlyRateAtOffer),
    assessmentFee: selectedOffer?.assessmentFeeAtOffer == null ? Number(engagement.assessmentFee) : Number(selectedOffer.assessmentFeeAtOffer),
  };
}
function buildMatchingRequest(request?: SeekerRequest) {
  if (!request || request.status !== "OPEN") return null;
  const offered = request.providerResponses.some((offer) => offer.status === "OFFERED");
  const selected = request.providerResponses.some((offer) => offer.status === "SELECTED");
  if (request.jobEngagement || (selected && !offered)) return null;
  return { id: request.id, title: request.title, skillCategory: request.skillCategory, location: request.location,
    deliveryMode: request.deliveryMode, createdAt: request.matchingStartedAt,
    preferredStartAt: request.preferredStartAt, scheduledAt: request.scheduledAt ?? null,
    notified: request._count?.matches ?? 0, wave: request.matchingWave ?? 1, exhausted: !!request.matchingExhaustedAt };
}
type Props = {
  platformHeader: ReactNode;
  mode: Mode;
  verified: boolean;
  pendingRequestId: string | null;
  onModeChange: (mode: Mode) => void;
  onBack: () => void;
  onIdentityRequired: (requestId: string) => void;
  onStartVerification: () => void;
  onProviderJobCompleted?: () => void;
  initialProviderJobId?: string | null;
  initialProviderJobs?: ProviderJob[] | null;
  initialProviderRequests?: ProviderIncomingRequest[] | null;
  initialSeekerRequests?: SeekerRequest[] | null;
  initialSeekerRequestId?: string | null;
  initialSkillCategory?: string | null;
  onInitialSkillCategoryApplied?: () => void;
  onSeekerRequestOpened?: () => void;
  onProviderJobsUpdated?: (jobs: ProviderJob[]) => void;
  onProviderRequestsUpdated?: (requests: ProviderIncomingRequest[]) => void;
  onSeekerRequestsUpdated?: (requests: SeekerRequest[]) => void;
  onProviderJobOpened?: () => void;
  pendingOfferRequestId?: string | null;
  onPendingOfferReady?: (requestId: string) => void;
};
const C = { ink: "#191F1C", muted: "#59645E", primary: "#207E52", border: "#DDE5DF", surface: "#FFFFFF", warning: "#FFF6E4", warningInk: "#78551A", bg: "#F7F9F8", soft: "#E9F7EF" };

function getWorkElapsedMs(job: JobEngagement, now: number) {
  const accumulated = Math.max(0, Number(job.workAccumulatedMs ?? 0));
  if (!job.workSegmentStartedAt || job.workPausedAt || job.status !== "IN_PROGRESS") return accumulated;
  const startedAt = Date.parse(job.workSegmentStartedAt);
  return accumulated + (Number.isFinite(startedAt) ? Math.max(0, now - startedAt) : 0);
}

function formatGpsLocationLabel(latitude: number, longitude: number) {
  const lat = `${Math.abs(latitude).toFixed(5)}° ${latitude < 0 ? "S" : "N"}`;
  const lng = `${Math.abs(longitude).toFixed(5)}° ${longitude < 0 ? "W" : "E"}`;
  return `GPS location · ${lat}, ${lng}`;
}

function formatWorkDuration(milliseconds: number) {
  const totalSeconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

export function ProviderJobScreen(p: Props) {
  const insets = useSafeAreaInsets();
  const [requests, setRequests] = useState<ProviderIncomingRequest[]>(p.initialProviderRequests ?? []);
  const [myRequests, setMyRequests] = useState<SeekerRequest[]>(p.initialSeekerRequests ?? []);
  const [selectingOfferId, setSelectingOfferId] = useState<string | null>(null);
  const selectingOfferInProgressRef = useRef(false);
  const [activeOfferId, setActiveOfferId] = useState<string | null>(null);
  const [dismissedOfferIds, setDismissedOfferIds] = useState<string[]>([]);
  const activeOfferIdRef = useRef<string | null>(null);
  const dismissedOfferIdsRef = useRef<string[]>([]);
  activeOfferIdRef.current = activeOfferId;
  dismissedOfferIdsRef.current = dismissedOfferIds;
  const [autoOpenedOfferIds, setAutoOpenedOfferIds] = useState<string[]>([]);
  const [showProviderProfile, setShowProviderProfile] = useState(false);
  const explicitlyOpenedSeekerRequestIdRef = useRef<string | null>(p.initialSeekerRequestId ?? null);
  const [journeyScreen, setJourneyScreen] = useState<SeekerJourneyScreen | null>(() => {
    const isAwaitingJourneyAction = (request: SeekerRequest | undefined) => !!request
      && request.status !== "CANCELLED"
      && !!request.jobEngagement
      && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(request.jobEngagement.status);
    const selected = p.initialSeekerRequestId
      ? p.initialSeekerRequests?.find((request) => request.id === p.initialSeekerRequestId
        && request.status !== "CANCELLED"
        && (isAwaitingJourneyAction(request) || request.jobEngagement?.status === "COMPLETED"))
      : null;
    // Only unfinished engagements auto-open. Completed services return to Home;
    // any outstanding Service Provider rating remains available from Activities.
    const active = selected ?? p.initialSeekerRequests?.find((request) =>
      request.status !== "CANCELLED"
      && !!request.jobEngagement
      && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(request.jobEngagement.status),
    );
    return buildSeekerJourney(active);
  });
  const [providerOfferReview, setProviderOfferReview] = useState<{requestId:string;title:string;skillCategory:string;seekerName:string;responseId:string;status:string;hourlyRateAtOffer?:string|number|null;perKilometreRateAtOffer?:string|number|null}|null>(() => {
    const request = p.initialProviderRequests?.find((item) => item.id === p.pendingOfferRequestId);
    const response = request?.myResponse;
    return request && response ? { requestId: request.id, title: request.title, skillCategory: request.skillCategory,
      seekerName: [request.seeker?.firstName, request.seeker?.lastName].filter(Boolean).join(" ") || "Customer",
      responseId: response.id, status: response.status, hourlyRateAtOffer: response.hourlyRateAtOffer ?? null, perKilometreRateAtOffer: response.perKilometreRateAtOffer ?? null } : null;
  });
  const [pendingDotCount, setPendingDotCount] = useState(1);
  const [providerOfferResolution, setProviderOfferResolution] = useState<"DECLINED" | "CANCELLED" | "SELECTED" | null>(null);
  useEffect(() => {
    if (p.mode !== "provider" || !providerOfferReview || providerOfferReview.status !== "OFFERED") {
      setPendingDotCount(1);
      return;
    }
    let interval: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      setPendingDotCount(1);
      if (!interval) interval = setInterval(() => {
        setPendingDotCount((current) => current >= 3 ? 1 : current + 1);
      }, 450);
    };
    const stop = () => {
      if (interval) clearInterval(interval);
      interval = null;
      setPendingDotCount(1);
    };
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") start();
      else stop();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [p.mode, providerOfferReview?.requestId, providerOfferReview?.status]);
  const providerOfferRequest = providerOfferReview
    ? requests.find((item) => item.id === providerOfferReview.requestId)
    : undefined;
  // Keep tracking the exact offer after its review modal is dismissed. Selection can
  // happen later, and the selected job must still take priority over older jobs.
  const [providerSelectionWatch, setProviderSelectionWatch] = useState<{requestId:string;responseId:string}|null>(() => {
    const request = p.initialProviderRequests?.find((item) => item.id === p.pendingOfferRequestId);
    return request?.myResponse ? { requestId: request.id, responseId: request.myResponse.id } : null;
  });
  const [dismissedProviderOfferIds, setDismissedProviderOfferIds] = useState<string[]>([]);
  const [myJobs, setMyJobs] = useState<ProviderJob[]>(p.initialProviderJobs ?? []);
  const requestsRef = useRef(requests);
  const myRequestsRef = useRef(myRequests);
  const myJobsRef = useRef(myJobs);
  const updateProviderRequests = useCallback((next: ProviderIncomingRequest[] | ((current: ProviderIncomingRequest[]) => ProviderIncomingRequest[])) => {
    const value = typeof next === "function" ? next(requestsRef.current) : next;
    requestsRef.current = value;
    setRequests(value);
    p.onProviderRequestsUpdated?.(value);
  }, [p.onProviderRequestsUpdated]);
  const updateSeekerRequests = useCallback((next: SeekerRequest[] | ((current: SeekerRequest[]) => SeekerRequest[])) => {
    const value = typeof next === "function" ? next(myRequestsRef.current) : next;
    myRequestsRef.current = value;
    setMyRequests(value);
    p.onSeekerRequestsUpdated?.(value);
  }, [p.onSeekerRequestsUpdated]);
  const updateProviderJobs = useCallback((next: ProviderJob[] | ((current: ProviderJob[]) => ProviderJob[])) => {
    const value = typeof next === "function" ? next(myJobsRef.current) : next;
    myJobsRef.current = value;
    setMyJobs(value);
    p.onProviderJobsUpdated?.(value);
  }, [p.onProviderJobsUpdated]);
  const [providerJobsLoaded, setProviderJobsLoaded] = useState(p.initialProviderJobs != null);
  const [activeProviderJobId, setActiveProviderJobId] = useState<string | null>(p.initialProviderJobId ?? null);
  const [dismissedActiveJobIds, setDismissedActiveJobIds] = useState<string[]>([]);
  const [serviceChatMessages, setServiceChatMessages] = useState<ServiceChatMessage[]>([]);
  const [serviceChatDraft, setServiceChatDraft] = useState("");
  const [serviceChatBusy, setServiceChatBusy] = useState(false);
  const [serviceChatLoading, setServiceChatLoading] = useState(false);
  const [serviceChatOlderLoading, setServiceChatOlderLoading] = useState(false);
  const [serviceChatHasOlder, setServiceChatHasOlder] = useState(false);
  const serviceChatOlderExhaustedRef = useRef(false);
  const [contactDrawerOpen, setContactDrawerOpen] = useState(false);
  const [providerRoute, setProviderRoute] = useState<{requestId:string;origin:{latitude:number;longitude:number};coordinates:Array<{latitude:number;longitude:number}>}|null>(null);
  const [providerRouteLoading, setProviderRouteLoading] = useState(false);
  const [seekerRoute, setSeekerRoute] = useState<{requestId:string;coordinates:Array<{latitude:number;longitude:number}>;durationSeconds:number;distanceMeters:number|null}|null>(null);
  const seekerLiveLocationRef = useRef<{latitude:number;longitude:number}|null>(null);
  seekerLiveLocationRef.current = journeyScreen?.liveLatitude != null && journeyScreen?.liveLongitude != null
    ? { latitude: journeyScreen.liveLatitude, longitude: journeyScreen.liveLongitude } : null;
  const [navigationOpenedRequestIds, setNavigationOpenedRequestIds] = useState<string[]>([]);
  const activeChatRequestIdRef = useRef<string | null>(null);
  const hasLoadedIncomingRequestsRef = useRef(p.initialProviderRequests != null);
  const incomingRequestsLoadInFlightRef = useRef(false);
  const providerJobUpdatesInFlightRef = useRef(0);
  const providerJobUpdatesVersionRef = useRef(0);
  const providerJobsLoadVersionRef = useRef(0);
  const serviceChatLoadVersionRef = useRef(0);
  const serviceChatLoadInFlightRef = useRef(new Set<string>());
  const serviceChatSendInFlightRef = useRef(new Set<string>());
  const seekerRequestsLoadVersionRef = useRef(0);
  const [clockNow, setClockNow] = useState(Date.now());
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [estimateHours, setEstimateHours] = useState("");
  const [estimateHoursDropdownOpen, setEstimateHoursDropdownOpen] = useState(false);
  const [estimateNotes, setEstimateNotes] = useState("");
  const [assessmentDraftSaveStatus, setAssessmentDraftSaveStatus] = useState("Not saved yet");
  const [assessmentDraftAutosaveEnabled, setAssessmentDraftAutosaveEnabled] = useState(false);
  const assessmentDraftHydratedRequestIdRef = useRef<string | null>(null);
  const [estimateDecisionNoteDraft, setEstimateDecisionNoteDraft] = useState("");
  const [extraHours, setExtraHours] = useState("1");
  const [extraReason, setExtraReason] = useState("");
  const [completionNotes, setCompletionNotes] = useState("");
  const [completionEvidenceAssets, setCompletionEvidenceAssets] = useState<Array<{id:string;name:string;uri:string;contentType:string;sizeBytes:number}>>([]);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [evidenceUploadProgress, setEvidenceUploadProgress] = useState<{completed:number;total:number;current:number;fileName:string}|null>(null);
  const [completionReviewNote, setCompletionReviewNote] = useState("");
  const [disputeReasonDraft, setDisputeReasonDraft] = useState("");
  const [disputeReplyDraft, setDisputeReplyDraft] = useState("");
  const [disputeFormOpen, setDisputeFormOpen] = useState(false);
  const disputeDraftRequestIdRef = useRef<string | null>(null);
  const [disputeEvidenceAssets, setDisputeEvidenceAssets] = useState<Array<{id:string;name:string;uri:string;contentType:string;sizeBytes:number}>>([]);
  const [uploadingDisputeEvidence, setUploadingDisputeEvidence] = useState(false);
  useEffect(() => {
    const requestId = `${p.mode}:${p.mode === "provider" ? activeProviderJobId ?? "" : journeyScreen?.requestId ?? ""}`;
    if (disputeDraftRequestIdRef.current === requestId) return;
    disputeDraftRequestIdRef.current = requestId;
    setDisputeReasonDraft("");
    setDisputeReplyDraft("");
    setDisputeEvidenceAssets([]);
    setDisputeFormOpen(false);
  }, [p.mode, activeProviderJobId, journeyScreen?.requestId]);
  const [ratingDraft, setRatingDraft] = useState<{requestId:string;skillRating:number;platformRating:number;comment:string}|null>(null);
  const [seekerRatingDraft, setSeekerRatingDraft] = useState<{requestId:string;rating:number;comment:string}|null>(null);
  const [dismissedRatingRequestIds, setDismissedRatingRequestIds] = useState<string[]>([]);
  const [dismissedRatingsLoaded, setDismissedRatingsLoaded] = useState(false);
  const dismissedRatingRequestIdsRef = useRef(new Set<string>());
  const ratingDraftRef = useRef(ratingDraft);
  const seekerRatingDraftRef = useRef(seekerRatingDraft);
  ratingDraftRef.current = ratingDraft;
  seekerRatingDraftRef.current = seekerRatingDraft;
  const previousRatingModeRef = useRef(p.mode);
  useEffect(() => {
    let active = true;
    void readDismissedRatingIds()
      .then((ids) => {
        if (!active) return;
        dismissedRatingRequestIdsRef.current = new Set(ids);
        setDismissedRatingRequestIds(ids);
      })
      .finally(() => { if (active) setDismissedRatingsLoaded(true); });
    return () => { active = false; };
  }, []);
  const dismissRatingOpportunity = (requestId: string) => {
    if (!requestId || dismissedRatingRequestIdsRef.current.has(requestId)) return;
    const next = new Set(dismissedRatingRequestIdsRef.current);
    next.add(requestId);
    dismissedRatingRequestIdsRef.current = next;
    const ids = [...next];
    setDismissedRatingRequestIds(ids);
    void persistDismissedRatingIds(ids).catch((error) => console.warn("[AnySkill] Could not persist dismissed rating:", error));
  };
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      const requestId = p.mode === "seeker"
        ? ratingDraftRef.current?.requestId
        : seekerRatingDraftRef.current?.requestId;
      if (requestId) dismissRatingOpportunity(requestId);
    });
    return () => subscription.remove();
  }, [p.mode]);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const persistCurrentRating = () => {
      const requestId = p.mode === "seeker"
        ? ratingDraftRef.current?.requestId
        : seekerRatingDraftRef.current?.requestId;
      if (requestId) persistDismissedRatingIdOnWeb(requestId);
    };
    window.addEventListener("pagehide", persistCurrentRating);
    window.addEventListener("beforeunload", persistCurrentRating);
    return () => {
      window.removeEventListener("pagehide", persistCurrentRating);
      window.removeEventListener("beforeunload", persistCurrentRating);
    };
  }, [p.mode]);
  useEffect(() => () => {
    const requestId = previousRatingModeRef.current === "seeker"
      ? ratingDraftRef.current?.requestId
      : seekerRatingDraftRef.current?.requestId;
    if (!requestId || dismissedRatingRequestIdsRef.current.has(requestId)) return;
    const ids = [...dismissedRatingRequestIdsRef.current, requestId];
    dismissedRatingRequestIdsRef.current.add(requestId);
    void persistDismissedRatingIds(ids).catch((error) => console.warn("[AnySkill] Could not persist dismissed rating:", error));
  }, []);
  useEffect(() => {
    if (previousRatingModeRef.current === p.mode) return;
    if (previousRatingModeRef.current === "seeker" && ratingDraftRef.current) {
      dismissRatingOpportunity(ratingDraftRef.current.requestId);
      setRatingDraft(null);
      setJourneyScreen(null);
    }
    if (previousRatingModeRef.current === "provider" && seekerRatingDraftRef.current) {
      dismissRatingOpportunity(seekerRatingDraftRef.current.requestId);
      setSeekerRatingDraft(null);
      setActiveProviderJobId(null);
    }
    previousRatingModeRef.current = p.mode;
  }, [p.mode]);
  // Prevent a poll started before a successful rating POST from reopening its form.
  const ratedProviderRequestIdsRef = useRef(new Set<string>());
  const ratedSeekerRequestIdsRef = useRef(new Set<string>());
  const [jobActionBusy, setJobActionBusy] = useState(false);
  const jobActionInProgressRef = useRef(false);
  const [savedPaymentMethods, setSavedPaymentMethods] = useState<SavedPaymentMethod[]>([]);
  const [title, setTitle] = useState("");
  const [reviewingRequest, setReviewingRequest] = useState(false);
  const [addressSearch, setAddressSearch] = useState("");
  const autoJobLocationAttemptedRef = useRef(false);
  const jobLocationResolutionRef = useRef(0);
  const [jobLocationSuggestions, setJobLocationSuggestions] = useState<PlaceSuggestion[]>([]);
  const jobLocationPlacesSessionToken = useRef(Crypto.randomUUID().replaceAll("-", ""));
  const [editingLocation, setEditingLocation] = useState(false);
  const [category, setCategory] = useState("");
  const [skillSuggestions, setSkillSuggestions] = useState<Array<{name:string;providerCount:number}>>([]);
  const [skillQuery, setSkillQuery] = useState("");
  const [skillDropdownOpen, setSkillDropdownOpen] = useState(false);
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillHasMore, setSkillHasMore] = useState(false);
  const [skillLoadingMore, setSkillLoadingMore] = useState(false);
  const [skillSearchError, setSkillSearchError] = useState("");
  const skillSearchRequestRef = useRef(0);
  const [instructions, setInstructions] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [requestLatitude, setRequestLatitude] = useState<number | null>(null);
  const [requestLongitude, setRequestLongitude] = useState<number | null>(null);
  const [pickupSearch, setPickupSearch] = useState("");
  const [destinationSearch, setDestinationSearch] = useState("");
  const [pickupAddress, setPickupAddress] = useState("");
  const [pickupCoordinates, setPickupCoordinates] = useState<{latitude:number;longitude:number}|null>(null);
  const [destinationAddress, setDestinationAddress] = useState("");
  const [destinationCoordinates, setDestinationCoordinates] = useState<{latitude:number;longitude:number}|null>(null);
  const [pickupSuggestions, setPickupSuggestions] = useState<PlaceSuggestion[]>([]);
  const [destinationSuggestions, setDestinationSuggestions] = useState<PlaceSuggestion[]>([]);
  const pickupPlacesSessionToken = useRef(Crypto.randomUUID().replaceAll("-", ""));
  const destinationPlacesSessionToken = useRef(Crypto.randomUUID().replaceAll("-", ""));
  const [searchRadiusKm, setSearchRadiusKm] = useState(10);
  const [requestImageAssets, setRequestImageAssets] = useState<Array<{id:string;name:string;uri:string;contentType:string;sizeBytes:number}>>([]);
  const [uploadingRequestImages, setUploadingRequestImages] = useState(false);
  const [savedHomeLocation, setSavedHomeLocation] = useState<{homeLocationLabel:string|null;homeLatitude:number|null;homeLongitude:number|null} | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<"ONSITE" | "REMOTE" | "EITHER">("ONSITE");
  const [drivingServiceType, setDrivingServiceType] = useState<"PASSENGER_E_HAILING" | "DELIVERY" | "OTHER" | "">("");
  const [busy, setBusy] = useState(false);
  const requestSubmissionInProgressRef = useRef(false);
  const [seekerRequestsLoaded, setSeekerRequestsLoaded] = useState(p.initialSeekerRequests != null);
  const [matchingRequest, setMatchingRequest] = useState<{id:string;title:string;skillCategory:string;location:string|null;deliveryMode:string;createdAt:string;preferredStartAt?:string|null;scheduledAt?:string|null;notified:number;wave:number;exhausted:boolean}|null>(() => {
    const selected = p.initialSeekerRequestId
      ? p.initialSeekerRequests?.find((request) => request.id === p.initialSeekerRequestId)
      : null;
    const active = selected ?? p.initialSeekerRequests?.find((request) => request.status === "OPEN"
      && (!request.jobEngagement || !["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(request.jobEngagement.status)));
    return buildMatchingRequest(active);
  });
  useEffect(() => {
    if (p.initialSeekerRequestId) p.onSeekerRequestOpened?.();
  }, [p.initialSeekerRequestId, p.onSeekerRequestOpened]);
  const [scheduleDateTime, setScheduleDateTime] = useState(() => formatLocalDateTimeInput(new Date(Date.now() + 60 * 60 * 1000)));
  const [schedulePromptDismissed, setSchedulePromptDismissed] = useState(false);
  useEffect(() => {
    setSchedulePromptDismissed(false);
  }, [matchingRequest?.id]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [verificationPrompt, setVerificationPrompt] = useState(false);
  const [providerAvailable, setProviderAvailable] = useState(false);

  const isDrivingRequest = category.trim().toLocaleLowerCase("en-ZA") === "driving";
  useEffect(() => { if (isDrivingRequest) setDeliveryMode("ONSITE"); else setDrivingServiceType(""); }, [isDrivingRequest]);


  const displaySkillName = skillDisplayNameForSeeker;
  const canonicalSkillQuery = canonicalSkillCategoryForSeekerQuery;
  const searchSkills = useCallback(async (query: string, offset = 0, append = false) => {
    const normalized = canonicalSkillQuery(query);
    const requestId = ++skillSearchRequestRef.current;
    if (normalized.length > 0 && normalized.length < 2) {
      setSkillSuggestions([]);
      setSkillHasMore(false);
      setSkillSearchError("");
      setSkillBusy(false);
      setSkillLoadingMore(false);
      return;
    }
    if (append) setSkillLoadingMore(true);
    else {
      setSkillSearchError("");
      if (normalized.length >= 2) setSkillBusy(true);
    }
    try {
      const params = new URLSearchParams({ limit: normalized ? "20" : "8", offset: String(offset) });
      if (normalized) params.set("q", normalized);
      const result = await apiRequest<{items:Array<{name:string;providerCount:number}>;hasMore:boolean}>("/marketplace/skills?" + params.toString(), {}, true);
      if (requestId !== skillSearchRequestRef.current) return;
      setSkillSuggestions((current) => append ? [...current, ...result.items] : result.items);
      setSkillHasMore(result.hasMore);
    } catch {
      if (requestId === skillSearchRequestRef.current) {
        setSkillSearchError("We couldn't load services. Check your connection and try again.");
        if (!append) setSkillSuggestions([]);
      }
    } finally {
      if (requestId === skillSearchRequestRef.current) {
        setSkillBusy(false);
        setSkillLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    const initialSkill = p.mode === "seeker" ? p.initialSkillCategory?.trim() : "";
    if (!initialSkill || matchingRequest) return;
    setCategory(initialSkill);
    setSkillQuery(displaySkillName(initialSkill));
    void searchSkills(initialSkill);
    p.onInitialSkillCategoryApplied?.();
  }, [p.initialSkillCategory, p.mode, matchingRequest?.id, p.onInitialSkillCategoryApplied]);

  useEffect(() => {
    if (isDrivingRequest || addressSearch.trim().length < 3 || !editingLocation) { setJobLocationSuggestions([]); return; }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await apiRequest<{suggestions:PlaceSuggestion[]}>("/marketplace/places/autocomplete?input=" + encodeURIComponent(addressSearch.trim()) + "&sessionToken=" + encodeURIComponent(jobLocationPlacesSessionToken.current), {}, true);
        if (active) setJobLocationSuggestions(result.suggestions ?? []);
      } catch { if (active) setJobLocationSuggestions([]); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [addressSearch, editingLocation, isDrivingRequest]);

  useEffect(() => {
    if (!isDrivingRequest || pickupCoordinates || pickupSearch.trim().length < 3) { setPickupSuggestions([]); return; }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await apiRequest<{suggestions:PlaceSuggestion[]}>("/marketplace/places/autocomplete?input=" + encodeURIComponent(pickupSearch.trim()) + "&sessionToken=" + encodeURIComponent(pickupPlacesSessionToken.current), {}, true);
        if (active) setPickupSuggestions(result.suggestions ?? []);
      } catch { if (active) setPickupSuggestions([]); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [pickupSearch, pickupCoordinates, isDrivingRequest, requestLatitude, requestLongitude]);

  useEffect(() => {
    if (!isDrivingRequest || destinationCoordinates || destinationSearch.trim().length < 3) { setDestinationSuggestions([]); return; }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await apiRequest<{suggestions:PlaceSuggestion[]}>("/marketplace/places/autocomplete?input=" + encodeURIComponent(destinationSearch.trim()) + "&sessionToken=" + encodeURIComponent(destinationPlacesSessionToken.current), {}, true);
        if (active) setDestinationSuggestions(result.suggestions ?? []);
      } catch { if (active) setDestinationSuggestions([]); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [destinationSearch, destinationCoordinates, isDrivingRequest, requestLatitude, requestLongitude]);

  const addSkill = async () => {
    const value = canonicalSkillQuery(skillQuery);
    if (value.length < 2) { setError("Enter at least 2 characters for the skill."); return; }
    setSkillBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{items:Array<{name:string;providerCount:number}>}>("/marketplace/skills?q=" + encodeURIComponent(value), {}, true);
      const match = result.items.find((item) => item.name.trim().toLocaleLowerCase("en-ZA") === value.toLocaleLowerCase("en-ZA"))
        ?? result.items.find((item) => item.name.toLocaleLowerCase("en-ZA").includes(value.toLocaleLowerCase("en-ZA")) || value.toLocaleLowerCase("en-ZA").includes(item.name.toLocaleLowerCase("en-ZA")));
      if (match) {
        setCategory(match.name); setSkillQuery(displaySkillName(match.name));
        setNotice("This skill already exists in AnySkill. We selected the existing skill instead of creating a duplicate.");
      } else {
        setCategory(value); setSkillQuery(displaySkillName(value));
        setNotice("Skill added to this request. AnySkill will use the entered skill category for matching.");
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not check the skill catalogue."); }
    finally { setSkillBusy(false); }
  };

  const loadRequests = useCallback(async () => {
    if (incomingRequestsLoadInFlightRef.current) return;
    incomingRequestsLoadInFlightRef.current = true;
    const isInitialLoad = !hasLoadedIncomingRequestsRef.current;
    if (isInitialLoad) { setBusy(true); setError(""); }
    try {
      const result = await fetchMarketplaceData("providerRequests", async () => (await apiRequest<{ items: ProviderIncomingRequest[] }>("/marketplace/incoming-requests", {}, true)).items, 0);
      updateProviderRequests((current) => JSON.stringify(current) === JSON.stringify(result) ? current : result);
      
    } catch (e) {
      if (isInitialLoad) setError(e instanceof Error ? e.message : "Could not load incoming requests.");
    } finally {
      hasLoadedIncomingRequestsRef.current = true;
      incomingRequestsLoadInFlightRef.current = false;
      if (isInitialLoad) setBusy(false);
    }
  }, [updateProviderRequests]);

  const loadMyRequests = useCallback(async () => {
    const loadVersion = ++seekerRequestsLoadVersionRef.current;
    setBusy(true); setError("");
    try {
      const requestStartedAt = Date.now();
      const result = await fetchMarketplaceData("seekerRequests", () => apiRequest<SeekerRequest[]>("/marketplace/my-requests?_=" + Date.now(), {}, true), 0);
      const receivedAt = Date.now();
      if (loadVersion !== seekerRequestsLoadVersionRef.current) return;
      const serverNow = result.find((item) => item.jobEngagement?.serverNow)?.jobEngagement?.serverNow;
      if (serverNow) setClockOffsetMs(Date.parse(serverNow) - (requestStartedAt + receivedAt) / 2);
      updateSeekerRequests((current) => JSON.stringify(current) === JSON.stringify(result) ? current : result);
      
      setSeekerRequestsLoaded(true);

      // Restore an already-selected service immediately on first load. Do not
      // briefly expose the new-request form while the background poll catches up.
      const activeJourney = result.find((item) =>
        item.status !== "CANCELLED"
        && item.jobEngagement
        && !ratedProviderRequestIdsRef.current.has(item.id)
        && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(item.jobEngagement.status),
      );
      if (activeJourney?.jobEngagement) {
        const engagement = activeJourney.jobEngagement;
        const selectedOffer = activeJourney.providerResponses.find((offer) => offer.id === engagement.responseId)
          ?? activeJourney.providerResponses.find((offer) => offer.status === "SELECTED");
        const profile = selectedOffer?.provider?.providerProfile;
        setJourneyScreen((current) => ({ ...(current?.requestId === activeJourney.id ? current : {}),
          requestId: activeJourney.id,
          responseId: selectedOffer?.id ?? engagement.responseId ?? "",
          providerId: engagement.providerId ?? selectedOffer?.providerId ?? null,
          title: activeJourney.title,
          skillCategory: activeJourney.skillCategory ?? "",
          pickupLocation: activeJourney.pickupLocation ?? null,
          pickupLatitude: activeJourney.pickupLatitude ?? null,
          pickupLongitude: activeJourney.pickupLongitude ?? null,
          destinationLocation: activeJourney.destinationLocation ?? null,
          destinationLatitude: activeJourney.destinationLatitude ?? activeJourney.latitude,
          destinationLongitude: activeJourney.destinationLongitude ?? activeJourney.longitude,
          tripDistanceKm: activeJourney.tripDistanceKm == null ? null : Number(activeJourney.tripDistanceKm),
          perKilometreRate: engagement.perKilometreRate == null ? null : Number(engagement.perKilometreRate),
          isCancelled: activeJourney.status === "CANCELLED" || engagement.status === "CANCELLED",
          location: activeJourney.location,
          latitude: activeJourney.latitude,
          longitude: activeJourney.longitude,
          deliveryMode: activeJourney.deliveryMode,
          assessmentRequired: engagement.assessmentRequired !== false,
          providerName: profile?.publicName ?? "Your selected Service Provider",
          providerSkills: profile?.skillCategories ?? [], vehicle: profile?.vehicle ?? null,
          phone: selectedOffer?.provider?.phone ?? profile?.phone ?? null,
          liveLatitude: profile?.liveLatitude ?? null,
          liveLongitude: profile?.liveLongitude ?? null,
          liveLocationUpdatedAt: profile?.liveLocationUpdatedAt ?? null,
          providerEnRouteAt: engagement.providerEnRouteAt ?? null,
          providerArrivedAt: engagement.providerArrivedAt ?? null,
          seekerArrivalConfirmedAt: engagement.seekerArrivalConfirmedAt ?? null,
          assessmentStartedAt: engagement.assessmentStartedAt ?? null,
          assessmentCompletedAt: engagement.assessmentCompletedAt ?? null,
          workStartedAt: engagement.workStartedAt ?? null,
          workEndedAt: engagement.workEndedAt ?? null,
          completionSubmissions: engagement.completionSubmissions ?? [],
          disputes: engagement.disputes ?? [],
          engagementStatus: engagement.status ?? "ASSESSMENT_PENDING",
          paymentStatus: engagement.paymentStatus ?? "UNPAID",
          finalAmountDue: engagement.finalAmountDue == null ? null : Number(engagement.finalAmountDue),
          review: engagement.review ?? null,
          seekerReview: engagement.seekerReview ?? null,
          estimatedTotal: engagement.estimatedTotal == null ? null : Number(engagement.estimatedTotal),
          estimatedHours: engagement.estimatedHours == null ? null : Number(engagement.estimatedHours),
          estimateNotes: engagement.estimateNotes ?? null,
          hourlyRate: selectedOffer?.hourlyRateAtOffer == null ? Number(engagement.hourlyRate) : Number(selectedOffer.hourlyRateAtOffer),
          assessmentFee: selectedOffer?.assessmentFeeAtOffer == null ? Number(engagement.assessmentFee) : Number(selectedOffer.assessmentFeeAtOffer),
        }));
      } else {
        // When the Customer approves completed work, the request leaves the active
        // status list above. Promote the currently open journey from the fresh
        // API snapshot to COMPLETED so its optional Service Provider rating can appear.
        // Do not revive a dismissed/rated journey or one superseded by a newer request.
        setJourneyScreen((current) => {
          const completedCurrentRequest = current
            ? result.find((item) => item.id === current.requestId
              && item.status !== "CANCELLED"
              && item.jobEngagement?.status === "COMPLETED")
            : undefined;
          if (completedCurrentRequest
            && !ratedProviderRequestIdsRef.current.has(completedCurrentRequest.id)
            && !dismissedRatingRequestIdsRef.current.has(completedCurrentRequest.id)) {
            const completedJourney = buildSeekerJourney(completedCurrentRequest);
            if (shouldPreserveCompletedJourney(
              completedJourney,
              result,
              explicitlyOpenedSeekerRequestIdRef.current,
            )) return completedJourney;
          }
          return shouldPreserveCompletedJourney(
            current,
            result,
            explicitlyOpenedSeekerRequestIdRef.current,
          ) ? current : null;
        });
      }

      const activeOfferRequest = activeOfferIdRef.current
        ? result.find((item) => item.status === "OPEN" && item.providerResponses.some((offer) => offer.id === activeOfferIdRef.current && offer.status === "OFFERED"))
        : undefined;
      const pendingOfferRequest = result.find((item) => item.status === "OPEN" && item.providerResponses.some((offer) =>
        offer.status === "OFFERED" && !dismissedOfferIdsRef.current.includes(offer.id),
      ));
      const active = activeOfferRequest ?? pendingOfferRequest ?? result.find((item) =>
        item.status === "OPEN" && !item.jobEngagement && !item.providerResponses.some((offer) => offer.status === "SELECTED"),
      );
      setMatchingRequest(active ? {
        id: active.id, title: active.title, skillCategory: active.skillCategory, location: active.location,
        deliveryMode: active.deliveryMode,
        createdAt: active.matchingStartedAt, preferredStartAt: active.preferredStartAt, scheduledAt: active.scheduledAt ?? null,
        notified: active._count?.matches ?? 0, wave: active.matchingWave ?? 1, exhausted: !!active.matchingExhaustedAt,
      } : null);
    } catch (e) {
      if (loadVersion === seekerRequestsLoadVersionRef.current) setError(e instanceof Error ? e.message : "Could not load your requests.");
    } finally {
      if (loadVersion === seekerRequestsLoadVersionRef.current) setBusy(false);
    }
  }, [updateSeekerRequests]);

  const loadSavedPaymentMethods = useCallback(async () => {
    try {
      const methods = await apiRequest<SavedPaymentMethod[]>("/marketplace/payment-methods", {}, true);
      setSavedPaymentMethods(methods);
    } catch {
      setSavedPaymentMethods([]);
    }
  }, []);

  useEffect(() => {
    if (p.mode !== "seeker") return;
    // App navigation preloads the authoritative request snapshot before opening
    // this workspace. Avoid immediately downloading the same full list again.
    if (p.initialSeekerRequests == null) void loadMyRequests();
  }, [p.mode, p.initialSeekerRequests == null, loadMyRequests]);

  useEffect(() => {
    if (p.mode !== "seeker") return;
    // These supporting lookups do not depend on the request snapshot. Keep
    // them separate so the first request load cannot trigger them twice.
    void loadHomeLocation();
    void loadSavedPaymentMethods();
  }, [p.mode, loadSavedPaymentMethods, searchSkills]);

  useEffect(() => {
    if (p.mode !== "seeker" || !skillDropdownOpen) return;
    const query = skillQuery.trim();
    const timer = setTimeout(() => { void searchSkills(query); }, query.length >= 2 ? 300 : 0);
    return () => clearTimeout(timer);
  }, [skillQuery, skillDropdownOpen, p.mode, searchSkills]);

  // Open each incoming Service Provider offer automatically, once, as soon as the
  // Customer's refreshed request data contains it. One-at-a-time matching is
  // enforced by the API; this is the immediate presentation layer.
  useEffect(() => {
    if (p.mode !== "seeker") return;

    // Clear an offer selection that disappeared or changed state on the server.
    // A stale ID must never block the next live offer from opening automatically.
    if (activeOfferId) {
      const activeOfferStillAvailable = myRequests.some((request) =>
        request.status === "OPEN"
        && request.providerResponses.some((offer) => offer.id === activeOfferId && offer.status === "OFFERED"),
      );
      if (activeOfferStillAvailable) return;
      setActiveOfferId(null);
      setShowProviderProfile(false);
      return;
    }

    // Offers can arrive while the Customer is viewing a different open request
    // or while the matching request summary is being refreshed. Search all
    // currently open requests so a new offer always opens its review drawer.
    const nextRequest = myRequests.find((request) =>
      request.status === "OPEN"
      && request.providerResponses.some((offer) =>
        offer.status === "OFFERED"
        && !dismissedOfferIds.includes(offer.id)
        && !autoOpenedOfferIds.includes(offer.id),
      ),
    );
    if (!nextRequest) return;
    const nextOffer = nextRequest.providerResponses.find((offer) =>
      offer.status === "OFFERED"
      && !dismissedOfferIds.includes(offer.id)
      && !autoOpenedOfferIds.includes(offer.id),
    );
    if (!nextOffer) return;

    setMatchingRequest((current) => current?.id === nextRequest.id ? current : {
      id: nextRequest.id,
      title: nextRequest.title,
      skillCategory: nextRequest.skillCategory,
      location: nextRequest.location,
      deliveryMode: nextRequest.deliveryMode,
      createdAt: nextRequest.matchingStartedAt,
      preferredStartAt: nextRequest.preferredStartAt,
      scheduledAt: nextRequest.scheduledAt ?? null,
      notified: nextRequest._count?.matches ?? 0,
      wave: nextRequest.matchingWave ?? 1,
      exhausted: !!nextRequest.matchingExhaustedAt,
    });
    setAutoOpenedOfferIds((ids) => ids.includes(nextOffer.id) ? ids : [...ids, nextOffer.id]);
    setActiveOfferId(nextOffer.id);
    setShowProviderProfile(false);
  }, [p.mode, myRequests, activeOfferId, dismissedOfferIds, autoOpenedOfferIds]);

  useEffect(() => {
    let clock: ReturnType<typeof setInterval> | null = null;
    const startClock = () => {
      setClockNow(Date.now());
      if (!clock) clock = setInterval(() => setClockNow(Date.now()), 1000);
    };
    const stopClock = () => {
      if (clock) clearInterval(clock);
      clock = null;
    };
    if (AppState.currentState === "active") startClock();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") startClock();
      else stopClock();
    });
    return () => {
      stopClock();
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (p.mode !== "seeker") return;
    let active = true;
    let refreshing = false;
    const refreshJobState = async () => {
      if (AppState.currentState !== "active" || refreshing) return;
      refreshing = true;
      try {
        const loadVersion = ++seekerRequestsLoadVersionRef.current;
        const requestStartedAt = Date.now();
        const requestIdQuery = journeyScreen?.requestId
          ? "?requestId=" + encodeURIComponent(journeyScreen.requestId)
          : "";
        const snapshots = await apiRequest<SeekerRequestUpdate[]>("/marketplace/my-requests/updates" + requestIdQuery, {}, true);
        if (!active || loadVersion !== seekerRequestsLoadVersionRef.current) return;
        const receivedAt = Date.now();
        const currentRequests = myRequestsRef.current;
        const currentById = new Map(currentRequests.map((request) => [request.id, request]));
        const needsFullRefresh = snapshots.some((snapshot) =>
          !currentById.has(snapshot.id)
          || snapshot.providerResponses.some((response) => {
            const current = currentById.get(snapshot.id)?.providerResponses.find((item) => item.id === response.id);
            return !current
              || (!current.provider && !!response.provider)
              || (!current.provider?.providerProfile && !!response.provider?.providerProfile);
          }),
        );
        if (needsFullRefresh) {
          await loadMyRequests();
          return;
        }
        const snapshotById = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
        const result: SeekerRequest[] = currentRequests.map((current) => {
          const snapshot = snapshotById.get(current.id);
          if (!snapshot) return current;
          const jobEngagement = snapshot.jobEngagement
            ? {
                ...(current.jobEngagement ?? {}),
                ...snapshot.jobEngagement,
                adjustments: snapshot.jobEngagement.adjustments ?? current.jobEngagement?.adjustments ?? [],
                disputes: snapshot.jobEngagement.disputes ?? current.jobEngagement?.disputes ?? [],
              } as JobEngagement
            : null;
          const providerResponses = current.providerResponses.map((response) => {
            const updated = snapshot.providerResponses.find((item) => item.id === response.id);
            if (!updated) return response;
            return {
              ...response,
              ...updated,
              provider: response.provider && updated.provider
                ? {
                    ...response.provider,
                    ...(updated.provider.phone !== undefined ? { phone: updated.provider.phone } : {}),
                    providerProfile: response.provider.providerProfile
                      ? { ...response.provider.providerProfile, ...(updated.provider.providerProfile ?? {}) }
                      : null,
                  }
                : response.provider,
            };
          });
          return { ...current, ...snapshot, jobEngagement, providerResponses };
        });
        const serverNow = result.find((item) => item.jobEngagement?.serverNow)?.jobEngagement?.serverNow;
        if (active && loadVersion === seekerRequestsLoadVersionRef.current) {
          if (serverNow) setClockOffsetMs(Date.parse(serverNow) - (requestStartedAt + receivedAt) / 2);
          updateSeekerRequests((current) => JSON.stringify(current) === JSON.stringify(result) ? current : result);
          
          // Completed jobs are history, not active journeys. Only unfinished work
          // may be restored automatically by the polling loop.
          const activeJourney = result.find((item) =>
            item.status !== "CANCELLED"
            && item.jobEngagement
            && !ratedProviderRequestIdsRef.current.has(item.id)
            && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(item.jobEngagement.status),
          );
          if (activeJourney?.jobEngagement) {
            const engagement = activeJourney.jobEngagement;
            const selectedOffer = activeJourney.providerResponses.find((offer) => offer.id === engagement.responseId)
              ?? activeJourney.providerResponses.find((offer) => offer.status === "SELECTED");
            const profile = selectedOffer?.provider?.providerProfile;
            setJourneyScreen((current) => {
              const next = {
                ...(current?.requestId === activeJourney.id ? current : {}),
                requestId: activeJourney.id,
                responseId: selectedOffer?.id ?? engagement.responseId ?? "",
                providerId: engagement.providerId ?? selectedOffer?.providerId ?? null,
                title: activeJourney.title,
          skillCategory: activeJourney.skillCategory ?? "",
          pickupLocation: activeJourney.pickupLocation ?? null,
          destinationLocation: activeJourney.destinationLocation ?? null,
          tripDistanceKm: activeJourney.tripDistanceKm == null ? null : Number(activeJourney.tripDistanceKm),
          perKilometreRate: engagement.perKilometreRate == null ? null : Number(engagement.perKilometreRate),
                isCancelled: activeJourney.status === "CANCELLED" || engagement.status === "CANCELLED",
                location: activeJourney.location,
                latitude: activeJourney.latitude,
                longitude: activeJourney.longitude,
                deliveryMode: activeJourney.deliveryMode,
                assessmentRequired: engagement.assessmentRequired !== false,
                providerName: profile?.publicName ?? "Your selected Service Provider",
                providerSkills: profile?.skillCategories ?? [], vehicle: profile?.vehicle ?? null,
                phone: selectedOffer?.provider?.phone ?? profile?.phone ?? null,
                liveLatitude: profile?.liveLatitude ?? null,
                liveLongitude: profile?.liveLongitude ?? null,
                liveLocationUpdatedAt: profile?.liveLocationUpdatedAt ?? null,
                providerEnRouteAt: engagement.providerEnRouteAt ?? null,
                providerArrivedAt: engagement.providerArrivedAt ?? null,
                seekerArrivalConfirmedAt: engagement.seekerArrivalConfirmedAt ?? null,
                assessmentStartedAt: engagement.assessmentStartedAt ?? null,
                assessmentCompletedAt: engagement.assessmentCompletedAt ?? null,
                workStartedAt: engagement.workStartedAt ?? null,
                workEndedAt: engagement.workEndedAt ?? null,
                completionSubmissions: engagement.completionSubmissions ?? [],
                disputes: engagement.disputes ?? [],
                engagementStatus: engagement.status ?? "ASSESSMENT_PENDING",
                paymentStatus: engagement.paymentStatus ?? "UNPAID",
                finalAmountDue: engagement.finalAmountDue == null ? null : Number(engagement.finalAmountDue),
                review: engagement.review ?? null,
                seekerReview: engagement.seekerReview ?? null,
                estimatedTotal: engagement.estimatedTotal == null ? null : Number(engagement.estimatedTotal),
                estimatedHours: engagement.estimatedHours == null ? null : Number(engagement.estimatedHours),
                estimateNotes: engagement.estimateNotes ?? null,
                hourlyRate: selectedOffer?.hourlyRateAtOffer == null ? Number(engagement.hourlyRate) : Number(selectedOffer.hourlyRateAtOffer),
                assessmentFee: selectedOffer?.assessmentFeeAtOffer == null ? Number(engagement.assessmentFee) : Number(selectedOffer.assessmentFeeAtOffer),
              } satisfies SeekerJourneyScreen;
              return current && JSON.stringify(current) === JSON.stringify(next) ? current : next;
            });
          } else {
            // Keep the immediate completion view only while this remains the latest
            // request. An explicitly opened history item may also show its summary,
            // but a newer request always takes precedence.
            setJourneyScreen((current) => shouldPreserveCompletedJourney(
              current,
              result,
              explicitlyOpenedSeekerRequestIdRef.current,
            ) ? current : null);
          }
          const activeOfferRequest = activeOfferIdRef.current
            ? result.find((item) => item.status === "OPEN" && item.providerResponses.some((offer) => offer.id === activeOfferIdRef.current && offer.status === "OFFERED"))
            : undefined;
          const pendingOfferRequest = result.find((item) => item.status === "OPEN" && item.providerResponses.some((offer) =>
            offer.status === "OFFERED" && !dismissedOfferIdsRef.current.includes(offer.id),
          ));
          const active = activeOfferRequest ?? pendingOfferRequest ?? result.find((item) =>
            item.status === "OPEN" && !item.jobEngagement && !item.providerResponses.some((offer) => offer.status === "SELECTED"),
          );
          setMatchingRequest(active ? {
            id: active.id, title: active.title, skillCategory: active.skillCategory, location: active.location,
            deliveryMode: active.deliveryMode,
            createdAt: active.matchingStartedAt, preferredStartAt: active.preferredStartAt, scheduledAt: active.scheduledAt ?? null,
            notified: active._count?.matches ?? 0, wave: active.matchingWave ?? 1, exhausted: !!active.matchingExhaustedAt,
          } : null);
        }
      } catch {
        // Keep the last complete server-confirmed stage visible during network loss.
      } finally {
        refreshing = false;
      }
    };
    // The initial load already runs in the Customer workspace mount effect.
    // Revalidate promptly on resume, then use a calmer cadence while active.
    let refresh: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!refresh) refresh = setInterval(() => { void refreshJobState(); }, 5000);
    };
    const stopPolling = () => {
      if (refresh) clearInterval(refresh);
      refresh = null;
    };
    if (AppState.currentState === "active") startPolling();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refreshJobState();
        startPolling();
      } else {
        stopPolling();
      }
    });
    return () => {
      active = false;
      subscription.remove();
      stopPolling();
    };
  }, [p.mode, p.onSeekerRequestsUpdated, journeyScreen?.requestId, loadMyRequests, updateSeekerRequests]);

  useEffect(() => {
    if (p.mode !== "provider") return;
    if (p.pendingOfferRequestId) {
      const pendingRequest = requests.find((item) => item.id === p.pendingOfferRequestId);
      const pendingResponse = pendingRequest?.myResponse;
      if (pendingRequest && pendingResponse) {
        const seekerName = [pendingRequest.seeker?.firstName, pendingRequest.seeker?.lastName].filter(Boolean).join(" ") || "Customer";
        setProviderSelectionWatch({ requestId: pendingRequest.id, responseId: pendingResponse.id });
        setProviderOfferReview({ requestId: pendingRequest.id, title: pendingRequest.title, skillCategory: pendingRequest.skillCategory, seekerName, responseId: pendingResponse.id, status: pendingResponse.status });
        p.onPendingOfferReady?.(pendingRequest.id);
      }
      return;
    }
    const responseUpdates = requests.filter((item) => item.myResponse);
    if (!responseUpdates.length) return;
    if (!providerOfferReview) {
      const pending = responseUpdates.find((item) => item.myResponse?.status === "OFFERED"
        && !dismissedProviderOfferIds.includes(item.myResponse.id));
      if (!pending?.myResponse) return;
      setProviderSelectionWatch({ requestId: pending.id, responseId: pending.myResponse.id });
      const seekerName = [pending.seeker?.firstName, pending.seeker?.lastName].filter(Boolean).join(" ") || "Customer";
      setProviderOfferReview({ requestId: pending.id, title: pending.title, skillCategory: pending.skillCategory, seekerName, responseId: pending.myResponse.id, status: pending.myResponse.status });
      return;
    }
    const updated = responseUpdates.find((item) => item.id === providerOfferReview.requestId);
    if (!updated?.myResponse || updated.myResponse.id !== providerOfferReview.responseId) return;
    if (updated.myResponse.status !== providerOfferReview.status) {
      setProviderOfferReview({ ...providerOfferReview, status: updated.myResponse.status });
    }
  }, [p.mode, p.pendingOfferRequestId, p.onPendingOfferReady, requests, dismissedProviderOfferIds, providerOfferReview]);

  useEffect(() => {
    if (p.mode !== "provider" || !providerOfferReview || providerOfferResolution) return;
    if (!["WITHDRAWN", "DECLINED"].includes(providerOfferReview.status)) return;
    const request = requests.find((item) => item.id === providerOfferReview.requestId);
    setProviderOfferResolution(request?.status === "CANCELLED" ? "CANCELLED" : "DECLINED");
  }, [p.mode, providerOfferReview, providerOfferResolution, requests]);

  const providerSelectedJobReady = providerOfferResolution === "SELECTED" && !!myJobs.find((job) =>
    job.request.id === providerOfferReview?.requestId
    && job.responseId === providerOfferReview?.responseId
    && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(job.status),
  );

  useEffect(() => {
    if (p.mode !== "provider" || !providerOfferResolution) return;
    // For acceptance, keep the decision visible immediately, but start the
    // two-second handoff only once the matching service workspace is ready.
    if (providerOfferResolution === "SELECTED" && !providerSelectedJobReady) return;

    const timeout = setTimeout(() => {
      if (providerOfferResolution === "SELECTED") {
        const selectedJob = myJobsRef.current.find((job) =>
          job.request.id === providerOfferReview?.requestId
          && job.responseId === providerOfferReview?.responseId
          && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(job.status),
        );
        if (!selectedJob) return;
        setDismissedActiveJobIds((ids) => ids.filter((id) => id !== selectedJob.request.id));
        setActiveProviderJobId(selectedJob.request.id);
        setProviderSelectionWatch(null);
        setProviderOfferReview(null);
      } else {
        const responseId = providerOfferReview?.responseId;
        if (responseId) {
          setDismissedProviderOfferIds((ids) => ids.includes(responseId) ? ids : [...ids, responseId]);
          setProviderSelectionWatch((current) => current?.responseId === responseId ? null : current);
        }
        setProviderOfferReview(null);
        setActiveProviderJobId(null);
        setNotice(providerOfferResolution === "CANCELLED"
          ? "The Customer cancelled the entire service request. You are back at Service Provider Home and ready for the next request."
          : "The Customer declined your offer. You are back at Service Provider Home and ready for the next request.");
        p.onBack();
      }
      setProviderOfferResolution(null);
    }, 2000);
    return () => clearTimeout(timeout);
  }, [p.mode, providerOfferResolution, providerOfferReview?.requestId, providerOfferReview?.responseId, providerSelectedJobReady, p.onBack]);

  useEffect(() => {
    if (p.mode !== "provider" || !providerSelectionWatch) return;
    // Require two independent server confirmations: the exact offer must now
    // be SELECTED, and the selected-job endpoint must return its matching job.
    // A stale/unrelated job can never advance an offer still under review.
    const confirmedOffer = requests.find((item) => item.id === providerSelectionWatch.requestId)?.myResponse;
    if (confirmedOffer?.id !== providerSelectionWatch.responseId || confirmedOffer.status !== "SELECTED") return;
    // The Customer's confirmed decision should replace stage 2 immediately.
    // The navigation timer separately waits for the matching service workspace.
    if (!providerOfferResolution) setProviderOfferResolution("SELECTED");
  }, [p.mode, requests, myJobs, providerSelectionWatch, providerOfferResolution]);

  const providerCompletionNavigatedRef = useRef<string | null>(null);

  useEffect(() => {
    if (p.mode !== "provider" || !activeProviderJobId) return;
    const completedJob = myJobs.find((job) =>
      job.request.id === activeProviderJobId && job.status === "COMPLETED",
    );
    if (!completedJob || !completedJob.seekerReview || providerCompletionNavigatedRef.current === completedJob.request.id) return;

    // The Customer's approval is the completion gate. Once the persisted job
    // status reaches COMPLETED, leave the service workspace and return the
    // Service Provider to Home so they can wait for another request.
    providerCompletionNavigatedRef.current = completedJob.request.id;
    setActiveProviderJobId(null);
    p.onProviderJobCompleted?.();
  }, [p.mode, activeProviderJobId, myJobs, p.onProviderJobCompleted]);

  useEffect(() => {
    if (p.mode !== "provider") return;

    // A newly submitted offer must remain in review until the exact response is
    // represented by a server-created job. Do not let an older job in /my-jobs
    // pull the Service Provider into an assessment/service workspace prematurely.
    if (providerSelectionWatch || providerOfferReview?.status === "OFFERED") {
      if (activeProviderJobId) setActiveProviderJobId(null);
      return;
    }

    const currentJob = activeProviderJobId
      ? myJobs.find((job) => job.request.id === activeProviderJobId)
      : null;
    if (activeProviderJobId && (!currentJob
      || currentJob.status === "CANCELLED"
      || (currentJob.status === "COMPLETED" && !!currentJob.seekerReview)
      || dismissedActiveJobIds.includes(activeProviderJobId))) {
      setActiveProviderJobId(null);
      if (currentJob?.status === "CANCELLED") {
        setNotice("This service was cancelled. You are back on Service Provider Home.");
        p.onBack();
      }
    }
    // An active engagement always takes priority over the dashboard/list.
    // Completed and cancelled jobs remain outside the restored workspace.
  }, [p.mode, myJobs, dismissedActiveJobIds, activeProviderJobId, providerSelectionWatch, providerOfferReview?.status, p.onBack]);

  const loadServiceChat = useCallback(async (requestId: string) => {
    // The five-second refresh must not start another request while the same
    // conversation is still loading (for example on a slow or reconnecting link).
    if (serviceChatLoadInFlightRef.current.has(requestId)) return;
    serviceChatLoadInFlightRef.current.add(requestId);
    const loadVersion = ++serviceChatLoadVersionRef.current;
    setServiceChatLoading(true);
    try {
      const page = await apiRequest<{ messages: ServiceChatMessage[]; hasOlder: boolean }>("/marketplace/requests/" + requestId + "/chat", {}, true);
      // Ignore late responses from a chat that is no longer open.
      if (activeChatRequestIdRef.current === requestId && serviceChatLoadVersionRef.current === loadVersion) {
        const cachedMessages = readServiceChatCache(requestId) ?? [];
        const merged = new Map<string, ServiceChatMessage>();
        for (const message of [...cachedMessages, ...page.messages]) merged.set(message.id, message);
        const ordered = [...merged.values()].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
        writeServiceChatCache(requestId, ordered);
        setServiceChatMessages(ordered);
        if (!serviceChatOlderExhaustedRef.current) setServiceChatHasOlder(page.hasOlder);
      }
    } catch (e) {
      if (activeChatRequestIdRef.current === requestId && serviceChatLoadVersionRef.current === loadVersion) {
        setError(e instanceof Error ? e.message : "Could not load service chat.");
      }
    } finally {
      serviceChatLoadInFlightRef.current.delete(requestId);
      if (serviceChatLoadVersionRef.current === loadVersion) setServiceChatLoading(false);
    }
  }, []);

  const loadOlderServiceChatMessages = async () => {
    const requestId = activeChatRequestIdRef.current;
    const oldestMessage = serviceChatMessages[0];
    if (!requestId || !oldestMessage || serviceChatOlderLoading || !serviceChatHasOlder) return;
    setServiceChatOlderLoading(true);
    try {
      const page = await apiRequest<{ messages: ServiceChatMessage[]; hasOlder: boolean }>(
        "/marketplace/requests/" + requestId + "/chat?before=" + encodeURIComponent(oldestMessage.id),
        {},
        true,
      );
      if (activeChatRequestIdRef.current !== requestId) return;
      const currentMessages = readServiceChatCache(requestId) ?? serviceChatMessages;
      const merged = new Map<string, ServiceChatMessage>();
      for (const message of [...page.messages, ...currentMessages]) merged.set(message.id, message);
      const ordered = [...merged.values()].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
      writeServiceChatCache(requestId, ordered);
      setServiceChatMessages(ordered);
      serviceChatOlderExhaustedRef.current = !page.hasOlder;
      setServiceChatHasOlder(page.hasOlder);
    } catch (e) {
      if (activeChatRequestIdRef.current === requestId) {
        setError(e instanceof Error ? e.message : "Could not load earlier chat messages.");
      }
    } finally {
      setServiceChatOlderLoading(false);
    }
  };

  const sendServiceChatMessage = async (requestId: string) => {
    const body = serviceChatDraft.trim();
    if (!body || serviceChatBusy || serviceChatSendInFlightRef.current.has(requestId) || activeChatRequestIdRef.current !== requestId) return;
    serviceChatSendInFlightRef.current.add(requestId);
    setServiceChatBusy(true); setError("");
    try {
      await apiRequest("/marketplace/requests/" + requestId + "/chat", { method: "POST", body: JSON.stringify({ body }) }, true);
      // A send already in flight remains attached to its original request,
      // but must not clear or refresh a different request's chat.
      if (activeChatRequestIdRef.current === requestId) {
        setServiceChatDraft("");
        await loadServiceChat(requestId);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not send your message."); }
    finally {
      serviceChatSendInFlightRef.current.delete(requestId);
      setServiceChatBusy(false);
    }
  };

  const activeChatRequestId = p.mode === "provider" ? activeProviderJobId : p.mode === "seeker" ? journeyScreen?.requestId ?? null : null;
  useEffect(() => {
    activeChatRequestIdRef.current = activeChatRequestId;
    // Never leave another service's messages or unsent draft visible when
    // switching between selected jobs / seeker journeys.
    const cachedChatMessages = activeChatRequestId ? readServiceChatCache(activeChatRequestId) ?? [] : [];
    setServiceChatMessages(cachedChatMessages);
    setServiceChatHasOlder(cachedChatMessages.length >= 200);
    serviceChatOlderExhaustedRef.current = false;
    setServiceChatOlderLoading(false);
    setServiceChatDraft("");
    serviceChatLoadVersionRef.current += 1;
    if (!activeChatRequestId) {
      setServiceChatLoading(false);
      return;
    }
    const refreshChat = () => {
      if (AppState.currentState === "active") void loadServiceChat(activeChatRequestId);
    };
    refreshChat();
    let timer: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!timer) timer = setInterval(refreshChat, 5000);
    };
    const stopPolling = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState === "active") startPolling();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        refreshChat();
        startPolling();
      } else {
        stopPolling();
      }
    });
    return () => {
      stopPolling();
      subscription.remove();
      serviceChatLoadVersionRef.current += 1;
    };
  }, [activeChatRequestId, loadServiceChat]);

  useEffect(() => {
    if (!journeyScreen) return;
    const request = myRequests.find((item) => item.id === journeyScreen.requestId);
    const offer = request?.providerResponses.find((item) => item.id === journeyScreen.responseId);
    const profile = offer?.provider?.providerProfile;
    const liveAt = profile?.liveLocationUpdatedAt ?? null;
    const isFresh = !!liveAt && Date.now() - Date.parse(liveAt) <= 60_000;
    setJourneyScreen((current) => {
      if (!current || current.requestId !== journeyScreen.requestId) return current;
      const liveLatitude = isFresh ? profile?.liveLatitude ?? null : null;
      const liveLongitude = isFresh ? profile?.liveLongitude ?? null : null;
      const phone = offer?.provider?.phone ?? profile?.phone ?? current.phone;
      const providerEnRouteAt = request?.jobEngagement?.providerEnRouteAt ?? current.providerEnRouteAt;
      const providerArrivedAt = request?.jobEngagement?.providerArrivedAt ?? current.providerArrivedAt;
      const seekerArrivalConfirmedAt = request?.jobEngagement?.seekerArrivalConfirmedAt ?? current.seekerArrivalConfirmedAt;
      const assessmentStartedAt = request?.jobEngagement?.assessmentStartedAt ?? current.assessmentStartedAt;
      const assessmentCompletedAt = request?.jobEngagement?.assessmentCompletedAt ?? current.assessmentCompletedAt;
      const engagementStatus = request?.jobEngagement?.status ?? current.engagementStatus;
      const estimatedTotal = request?.jobEngagement?.estimatedTotal == null ? current.estimatedTotal : Number(request.jobEngagement.estimatedTotal);
      const estimatedHours = request?.jobEngagement?.estimatedHours == null ? current.estimatedHours : Number(request.jobEngagement.estimatedHours);
      const estimateNotes = request?.jobEngagement?.estimateNotes ?? current.estimateNotes;
      if (current.liveLatitude === liveLatitude && current.liveLongitude === liveLongitude
        && current.liveLocationUpdatedAt === (isFresh ? liveAt : null) && current.phone === phone
        && current.providerEnRouteAt === providerEnRouteAt && current.providerArrivedAt === providerArrivedAt && current.seekerArrivalConfirmedAt === seekerArrivalConfirmedAt
        && current.assessmentStartedAt === assessmentStartedAt && current.assessmentCompletedAt === assessmentCompletedAt
        && current.engagementStatus === engagementStatus && current.estimatedTotal === estimatedTotal && current.estimatedHours === estimatedHours && current.estimateNotes === estimateNotes) return current;
      return { ...current, liveLatitude, liveLongitude, liveLocationUpdatedAt: isFresh ? liveAt : null, phone, providerEnRouteAt, providerArrivedAt, seekerArrivalConfirmedAt, assessmentStartedAt, assessmentCompletedAt, engagementStatus, estimatedTotal, estimatedHours, estimateNotes };
    });
  }, [myRequests, journeyScreen?.requestId, journeyScreen?.responseId]);

  const activeProviderJobForRoute = myJobs.find((item) => item.request.id === activeProviderJobId);
  const routeIsDriving = activeProviderJobForRoute?.request.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving";
  const routeIsDrivingTripActive = routeIsDriving && activeProviderJobForRoute?.status === "IN_PROGRESS" && !!activeProviderJobForRoute.workStartedAt;
  const routeTargetLatitude = routeIsDriving && !routeIsDrivingTripActive ? activeProviderJobForRoute?.request.pickupLatitude : activeProviderJobForRoute?.request.latitude;
  const routeTargetLongitude = routeIsDriving && !routeIsDrivingTripActive ? activeProviderJobForRoute?.request.pickupLongitude : activeProviderJobForRoute?.request.longitude;
  useEffect(() => {
    // Do not request or render route data until the Service Provider explicitly confirms
    // departure. Keep the route available while they are en route and hide it
    // once the Customer confirms arrival.
    if (p.mode !== "provider" || !activeProviderJobId || !activeProviderJobForRoute
      || !activeProviderJobForRoute.providerEnRouteAt
      || (activeProviderJobForRoute.seekerArrivalConfirmedAt && !routeIsDrivingTripActive)
      || routeTargetLatitude == null || routeTargetLongitude == null
      || activeProviderJobForRoute.request.deliveryMode === "REMOTE") {
      setProviderRoute(null);
      setProviderRouteLoading(false);
      return;
    }
    let active = true;
    const loadRoute = async () => {
      setProviderRouteLoading(true);
      try {
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        const origin = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        const route = await apiRequest<{coordinates:Array<{latitude:number;longitude:number}>;durationSeconds:number;distanceMeters:number|null}>(
          `/marketplace/requests/${activeProviderJobId}/provider-route?originLatitude=${origin.latitude}&originLongitude=${origin.longitude}`,
          {}, true,
        );
        if (active) setProviderRoute({ requestId: activeProviderJobId, origin, coordinates: route.coordinates });
      } catch (e) {
        if (active) {
          setProviderRoute(null);
          setError(e instanceof Error ? e.message : "Could not load the full driving route.");
        }
      } finally {
        if (active) setProviderRouteLoading(false);
      }
    };
    void loadRoute();
    return () => { active = false; };
  }, [p.mode, activeProviderJobId, activeProviderJobForRoute?.providerEnRouteAt, activeProviderJobForRoute?.seekerArrivalConfirmedAt, activeProviderJobForRoute?.status, activeProviderJobForRoute?.workStartedAt, routeTargetLatitude, routeTargetLongitude, activeProviderJobForRoute?.request.deliveryMode, routeIsDriving, routeIsDrivingTripActive]);

  useEffect(() => {
    if (p.mode !== "seeker" || !journeyScreen
      || journeyScreen.skillCategory.trim().toLocaleLowerCase("en-ZA") !== "driving"
      || !journeyScreen.providerEnRouteAt
      || journeyScreen.isCancelled
      || ["COMPLETED", "CANCELLED"].includes(journeyScreen.engagementStatus)
      || seekerLiveLocationRef.current == null) {
      setSeekerRoute(null);
      return;
    }
    let active = true;
    const loadSeekerRoute = async () => {
      if (!active || AppState.currentState !== "active") return;
      try {
        const origin = seekerLiveLocationRef.current;
        if (!origin) return;
        const route = await apiRequest<{coordinates:Array<{latitude:number;longitude:number}>;durationSeconds:number;distanceMeters:number|null}>(
          `/marketplace/requests/${journeyScreen.requestId}/seeker-route?originLatitude=${origin.latitude}&originLongitude=${origin.longitude}`,
          {}, true,
        );
        if (active && route.coordinates?.length > 1 && Number.isFinite(route.durationSeconds)) setSeekerRoute({ requestId: journeyScreen.requestId, coordinates: route.coordinates, durationSeconds: route.durationSeconds, distanceMeters: route.distanceMeters ?? null });
      } catch {
        if (active) setSeekerRoute((current) => current?.requestId === journeyScreen.requestId ? current : null);
      }
    };
    void loadSeekerRoute();
    let interval: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!interval) interval = setInterval(() => { void loadSeekerRoute(); }, 30_000);
    };
    const stopPolling = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };
    if (AppState.currentState === "active") startPolling();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void loadSeekerRoute();
        startPolling();
      } else {
        stopPolling();
      }
    });
    return () => {
      active = false;
      stopPolling();
      subscription.remove();
    };
  }, [p.mode, journeyScreen?.requestId, journeyScreen?.skillCategory, journeyScreen?.providerEnRouteAt, journeyScreen?.isCancelled, journeyScreen?.engagementStatus, journeyScreen?.liveLatitude != null && journeyScreen?.liveLongitude != null]);

  const acceptRequest = async (request: ProviderIncomingRequest) => {
    if (!p.verified) { p.onIdentityRequired(request.id); return; }
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiRequest<{id:string;status:string;hourlyRateAtOffer?:string|number|null;perKilometreRateAtOffer?:string|number|null}>(`/marketplace/requests/${request.id}/accept`, {
        method: "POST",
      }, true);
      const seekerName = [request.seeker?.firstName, request.seeker?.lastName].filter(Boolean).join(" ") || "Customer";
      setProviderSelectionWatch({ requestId: request.id, responseId: response.id });
      setProviderOfferReview({ requestId: request.id, title: request.title, skillCategory: request.skillCategory, seekerName, responseId: response.id, status: response.status, hourlyRateAtOffer: response.hourlyRateAtOffer ?? request.myResponse?.hourlyRateAtOffer ?? null, perKilometreRateAtOffer: response.perKilometreRateAtOffer ?? request.myResponse?.perKilometreRateAtOffer ?? null });
      setNotice("");
      await loadRequests();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send your offer.");
    } finally {
      jobActionInProgressRef.current = false;
      setBusy(false);
    }
  };
  
  const withdrawProviderOffer = async () => {
    if (!providerOfferReview || providerOfferReview.status !== "OFFERED" || jobActionBusy) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError("");
    try {
      await apiRequest(`/marketplace/requests/${providerOfferReview.requestId}/offers/${providerOfferReview.responseId}/withdraw`, { method: "POST" }, true);
      setProviderSelectionWatch((current) => current?.requestId === providerOfferReview.requestId && current.responseId === providerOfferReview.responseId ? null : current);
      setProviderOfferReview(null);
      setActiveProviderJobId(null);
      setNotice("You withdrew your offer. You are back at Service Provider Home and can wait for another request.");
      await loadRequests();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not withdraw this offer.");
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };


  const selectProvider = (requestId: string, responseId: string) => {
    // Treat the API as the source of truth. The offer drawer can outlive a
    // background refresh, so stale local request data must not silently block
    // the explicit Customer action. The server validates request and offer state.
    void performSelectProvider(requestId, responseId);
  };

  const performSelectProvider = async (requestId: string, responseId: string) => {
    if (selectingOfferInProgressRef.current) return;
    selectingOfferInProgressRef.current = true;
    setSelectingOfferId(responseId); setError(""); setNotice("");
    try {
      const result = await apiRequest<{success:boolean;requestId:string;selectedResponseId:string;status:string}>(`/marketplace/requests/${requestId}/select-provider`, {
        method: "POST", body: JSON.stringify({ responseId }),
      }, true);
      const selectedRequest = myRequests.find((item) => item.id === requestId);
      const selectedOffer = selectedRequest?.providerResponses.find((offer) => offer.id === responseId);
      const selectedSkillCategory = selectedRequest?.skillCategory ?? matchingRequest?.skillCategory ?? "";
      const expectedStatus = selectedSkillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? "ESTIMATE_APPROVED" : "ASSESSMENT_PENDING";
      // Do not show the Customer journey unless the server confirms the exact
      // response and workflow state selected in this confirmation dialog.
      if (!result.success || result.requestId !== requestId || result.selectedResponseId !== responseId || result.status !== expectedStatus) {
        throw new Error("The server did not confirm this Service Provider selection. Refresh your requests before continuing.");
      }
      setJourneyScreen({
        requestId,
        responseId,
        providerId: selectedOffer?.providerId ?? null,
        title: selectedRequest?.title ?? matchingRequest?.title ?? "Your service",
        skillCategory: selectedSkillCategory,
        isCancelled: selectedRequest?.status === "CANCELLED",
        location: selectedRequest?.location ?? matchingRequest?.location ?? null,
        latitude: selectedRequest?.latitude ?? null,
        longitude: selectedRequest?.longitude ?? null,
        pickupLocation: selectedRequest?.pickupLocation ?? null,
        destinationLocation: selectedRequest?.destinationLocation ?? null,
        tripDistanceKm: selectedRequest?.tripDistanceKm == null ? null : Number(selectedRequest.tripDistanceKm),
        perKilometreRate: selectedOffer?.perKilometreRateAtOffer == null ? null : Number(selectedOffer.perKilometreRateAtOffer),
        deliveryMode: selectedRequest?.deliveryMode ?? matchingRequest?.deliveryMode ?? "ONSITE",
        assessmentRequired: selectedOffer?.assessmentRequiredAtOffer !== false,
        providerName: selectedOffer?.provider?.providerProfile?.publicName ?? "Your selected Service Provider",
        providerSkills: selectedOffer?.provider?.providerProfile?.skillCategories ?? [],
        phone: selectedOffer?.provider?.phone ?? selectedOffer?.provider?.providerProfile?.phone ?? null,
        liveLatitude: selectedOffer?.provider?.providerProfile?.liveLatitude ?? null,
        liveLongitude: selectedOffer?.provider?.providerProfile?.liveLongitude ?? null,
        liveLocationUpdatedAt: selectedOffer?.provider?.providerProfile?.liveLocationUpdatedAt ?? null,
        providerEnRouteAt: null,
        providerArrivedAt: null,
        seekerArrivalConfirmedAt: null,
        assessmentStartedAt: null,
        assessmentCompletedAt: null,
        workStartedAt: null,
        workEndedAt: null,
        completionSubmissions: [],
        disputes: [],
        engagementStatus: result.status,
        paymentStatus: "UNPAID",
        finalAmountDue: null,
        review: null,
        seekerReview: null,
        estimatedTotal: selectedSkillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? Number((Number(selectedRequest?.tripDistanceKm ?? 0) * Number(selectedOffer?.perKilometreRateAtOffer ?? 0)).toFixed(2)) : null,
        estimatedHours: null,
        estimateNotes: null,
        hourlyRate: selectedOffer?.hourlyRateAtOffer == null ? null : Number(selectedOffer.hourlyRateAtOffer),
        assessmentFee: selectedOffer?.assessmentFeeAtOffer == null ? null : Number(selectedOffer.assessmentFeeAtOffer),
      });
      setNotice("Service Provider selected. Your request is now closed to further offers.");
      setActiveOfferId(null);
      setMatchingRequest(null);
      await loadMyRequests();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not select this Service Provider.";
      // Refresh first: loadMyRequests clears transient errors while loading.
      await loadMyRequests();
      setError(message);
    } finally {
      selectingOfferInProgressRef.current = false;
      setSelectingOfferId(null);
    }
  };

  const declineProviderOffer = async (requestId: string, responseId: string) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/marketplace/requests/${requestId}/offers/${responseId}/decline`, { method: "POST" }, true);
      setDismissedOfferIds((ids) => [...ids, responseId]);
      setActiveOfferId(null);
      setShowProviderProfile(false);
      setNotice("Offer declined. Your request remains open while AnySkill continues matching.");
      await loadMyRequests();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not decline this offer.");
      await loadMyRequests();
    } finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const startWork = async (requestId: string) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError("");
    try { await apiRequest(`/marketplace/requests/${requestId}/start-work`, { method: "POST" }, true); await loadMyJobs(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not start work."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const changeWorkBreak = async (requestId: string, paused: boolean) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/marketplace/requests/${requestId}/${paused ? "work-break" : "resume-work"}`, { method: "POST" }, true);
      setNotice(paused ? "Work timer paused. Break time will not be counted." : "Work timer resumed.");
      await loadMyJobs();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the work timer.");
      await loadMyJobs();
    } finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const requestExtraHours = async (requestId: string) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError("");
    try {
      await apiRequest(`/marketplace/requests/${requestId}/additional-hours`, { method: "POST", body: JSON.stringify({ additionalHours: Number(extraHours), reason: extraReason.trim() }) }, true);
      setNotice("Additional-hours request sent. Do not perform the extra work until approved.");
      setExtraReason(""); await loadMyJobs();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not request additional hours."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const decideEstimate = async (requestId: string, approved: boolean) => {
    const note = estimateDecisionNoteDraft.trim();
    if (!approved && note.length < 10) {
      setError("Explain what needs to change (at least 10 characters) before requesting a revised estimate.");
      return;
    }
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/marketplace/requests/${requestId}/estimate-decision`, { method: "POST", body: JSON.stringify({ approved, note: approved ? undefined : note }) }, true);
      setEstimateDecisionNoteDraft("");
      setNotice(approved ? "Estimate approved. The Service Provider may now start work." : "Revision requested. The Service Provider can see your feedback and submit an updated estimate.");
      await loadMyRequests();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit your decision."); await loadMyRequests(); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const decideExtraHours = async (requestId: string, adjustmentId: string, approved: boolean) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError("");
    try {
      await apiRequest(`/marketplace/requests/${requestId}/additional-hours/${adjustmentId}/decision`, { method: "POST", body: JSON.stringify({ approved, note: approved ? undefined : "Additional hours not approved." }) }, true);
      setNotice(approved ? "Additional hours approved." : "Additional hours rejected.");
      await loadMyRequests();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not decide additional hours."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };


  const pickCompletionEvidence = async (source: "camera" | "library" = "library") => {
    if (completionEvidenceAssets.length >= 8) { setError("You can attach up to 8 photos."); return; }
    if (source === "camera") {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) { setError("Allow camera access to capture completion evidence."); return; }
    } else {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) { setError("Allow photo-library access to attach completion evidence."); return; }
    }
    const result = source === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: 8 - completionEvidenceAssets.length, quality: 0.85 });
    if (result.canceled) return;
    setUploadingEvidence(true); setError(""); setNotice("");
    try {
      setEvidenceUploadProgress({ completed: 0, total: result.assets.length, current: 1, fileName: result.assets[0]?.fileName ?? "Photo" });
      for (const [fileIndex, file] of result.assets.entries()) {
        const uploadFile = Platform.OS === "web" ? null : new File(file.uri);
        const browserBlob = Platform.OS === "web" ? (file.file ?? await (await fetch(file.uri)).blob()) : null;
        const fileName = file.fileName ?? uploadFile?.name ?? "completion-photo.jpg";
        setEvidenceUploadProgress({ completed: fileIndex, total: result.assets.length, current: fileIndex + 1, fileName });
        const size = browserBlob?.size ?? uploadFile?.size ?? file.fileSize ?? 0;
        const extension = fileName.split(".").pop()?.toLowerCase();
        const extensionMime: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
        const mime = [browserBlob?.type, uploadFile?.type, file.mimeType, extensionMime[extension ?? ""]]
          .map((value) => value?.toLowerCase().split(";")[0]?.trim())
          .find((value) => value && ["image/jpeg", "image/png", "image/webp"].includes(value));
        if (!mime) throw new Error("Only JPEG, PNG and WebP photos are supported.");
        if (!Number.isFinite(size) || size < 1 || size > 10 * 1024 * 1024) throw new Error("Each photo must be no larger than 10 MB.");
        const reservation = await apiRequest<{assetId:string;cloudName:string;apiKey:string;timestamp:number;signature:string;publicId:string;assetFolder:string}>("/marketplace/media/uploads", {
          method: "POST", body: JSON.stringify({ fileName, contentType: mime, sizeBytes: size }),
        }, true);
        const uploadUrl = `https://api.cloudinary.com/v1_1/${reservation.cloudName}/image/upload`;
        const uploadParameters = {
          api_key: reservation.apiKey, timestamp: String(reservation.timestamp), signature: reservation.signature,
          public_id: reservation.publicId, folder: reservation.assetFolder, type: "authenticated",
          overwrite: "false", unique_filename: "false", use_filename: "false",
        };
        let uploadStatus: number;
        let uploadBody: string;
        if (Platform.OS === "web") {
          const form = new FormData();
          form.append("file", browserBlob as Blob, fileName);
          Object.entries(uploadParameters).forEach(([key, value]) => form.append(key, value));
          const response = await fetch(uploadUrl, { method: "POST", body: form });
          uploadStatus = response.status; uploadBody = await response.text();
        } else {
          const response = await uploadFile!.upload(uploadUrl, {
            httpMethod: "POST", uploadType: UploadType.MULTIPART, fieldName: "file", mimeType: mime,
            parameters: uploadParameters,
          });
          uploadStatus = response.status; uploadBody = response.body;
        }
        if (uploadStatus < 200 || uploadStatus >= 300) {
          let detail = "";
          try { detail = (JSON.parse(uploadBody) as {error?:{message?:string}}).error?.message ?? ""; }
          catch { detail = uploadBody; }
          throw new Error(detail || `Cloudinary rejected the upload (HTTP ${uploadStatus}). Please try again.`);
        }
        await apiRequest("/marketplace/media/uploads/confirm", { method: "POST", body: JSON.stringify({ assetId: reservation.assetId }) }, true);
        setCompletionEvidenceAssets((current) => [...current, { id: reservation.assetId, name: fileName, uri: file.uri, contentType: mime, sizeBytes: size }]);
        setEvidenceUploadProgress({ completed: fileIndex + 1, total: result.assets.length, current: fileIndex + 1, fileName });
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not upload evidence photos."); }
    finally { setUploadingEvidence(false); setEvidenceUploadProgress(null); }
  };

  const pickDisputeEvidence = async () => {
    if (disputeEvidenceAssets.length >= 8) { setError("You can attach up to 8 dispute evidence photos."); return; }
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { setError("Allow photo-library access to attach dispute evidence."); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: 8 - disputeEvidenceAssets.length, quality: 0.85 });
    if (result.canceled) return;
    setUploadingDisputeEvidence(true); setError(""); setNotice("");
    try {
      for (const file of result.assets) {
        const uploadFile = Platform.OS === "web" ? null : new File(file.uri);
        const browserBlob = Platform.OS === "web" ? (file.file ?? await (await fetch(file.uri)).blob()) : null;
        const fileName = file.fileName ?? uploadFile?.name ?? "dispute-evidence.jpg";
        const size = browserBlob?.size ?? uploadFile?.size ?? file.fileSize ?? 0;
        const extension = fileName.split(".").pop()?.toLowerCase();
        const extensionMime: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
        const mime = [browserBlob?.type, uploadFile?.type, file.mimeType, extensionMime[extension ?? ""]]
          .map((value) => value?.toLowerCase().split(";")[0]?.trim())
          .find((value) => value && ["image/jpeg", "image/png", "image/webp"].includes(value));
        if (!mime) throw new Error("Only JPEG, PNG and WebP photos are supported.");
        if (!Number.isFinite(size) || size < 1 || size > 10 * 1024 * 1024) throw new Error("Each photo must be no larger than 10 MB.");
        const reservation = await apiRequest<{assetId:string;cloudName:string;apiKey:string;timestamp:number;signature:string;publicId:string;assetFolder:string}>("/marketplace/media/uploads", {
          method: "POST", body: JSON.stringify({ fileName, contentType: mime, sizeBytes: size, purpose: "JOB_DISPUTE_EVIDENCE" }),
        }, true);
        const uploadUrl = `https://api.cloudinary.com/v1_1/${reservation.cloudName}/image/upload`;
        const uploadParameters = {
          api_key: reservation.apiKey, timestamp: String(reservation.timestamp), signature: reservation.signature,
          public_id: reservation.publicId, folder: reservation.assetFolder, type: "authenticated",
          overwrite: "false", unique_filename: "false", use_filename: "false",
        };
        let uploadStatus: number;
        let uploadBody: string;
        if (Platform.OS === "web") {
          const form = new FormData();
          form.append("file", browserBlob as Blob, fileName);
          Object.entries(uploadParameters).forEach(([key, value]) => form.append(key, value));
          const response = await fetch(uploadUrl, { method: "POST", body: form });
          uploadStatus = response.status; uploadBody = await response.text();
        } else {
          const response = await uploadFile!.upload(uploadUrl, {
            httpMethod: "POST", uploadType: UploadType.MULTIPART, fieldName: "file", mimeType: mime,
            parameters: uploadParameters,
          });
          uploadStatus = response.status; uploadBody = response.body;
        }
        if (uploadStatus < 200 || uploadStatus >= 300) {
          let detail = "";
          try { detail = (JSON.parse(uploadBody) as {error?:{message?:string}}).error?.message ?? ""; }
          catch { detail = uploadBody; }
          throw new Error(detail || `Cloudinary rejected the upload (HTTP ${uploadStatus}). Please try again.`);
        }
        await apiRequest("/marketplace/media/uploads/confirm", { method: "POST", body: JSON.stringify({ assetId: reservation.assetId }) }, true);
        setDisputeEvidenceAssets((current) => [...current, { id: reservation.assetId, name: fileName, uri: file.uri, contentType: mime, sizeBytes: size }]);
      }
      setNotice("Dispute evidence uploaded securely.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not upload dispute evidence."); }
    finally { setUploadingDisputeEvidence(false); }
  };

  const openJobDispute = async (requestId: string) => {
    if (disputeReasonDraft.trim().length < 20) { setError("Explain the dispute in at least 20 characters."); return; }
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      await apiRequest("/marketplace/requests/" + requestId + "/disputes", { method: "POST", body: JSON.stringify({ reason: disputeReasonDraft.trim(), evidenceAssetIds: disputeEvidenceAssets.map((asset) => asset.id) }) }, true);
      setDisputeReasonDraft(""); setDisputeEvidenceAssets([]); setDisputeFormOpen(false);
      setNotice("Dispute opened. The job is paused while AnySkill reviews both parties' responses.");
      await (p.mode === "provider" ? loadMyJobs() : loadMyRequests());
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open the dispute."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const replyToJobDispute = async (requestId: string, disputeId: string) => {
    if (disputeReplyDraft.trim().length < 10) { setError("Your dispute response must be at least 10 characters."); return; }
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      await apiRequest("/marketplace/requests/" + requestId + "/disputes/" + disputeId + "/messages", { method: "POST", body: JSON.stringify({ body: disputeReplyDraft.trim(), evidenceAssetIds: disputeEvidenceAssets.map((asset) => asset.id) }) }, true);
      setDisputeReplyDraft(""); setDisputeEvidenceAssets([]);
      await (p.mode === "provider" ? loadMyJobs() : loadMyRequests());
      setNotice("Your response and evidence have been added to the dispute.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not send your dispute response."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const renderDisputePanel = (requestId: string, dispute: JobDispute | undefined, providerId: string | null | undefined, allowOpen: boolean): ReactNode => {
    const isActive = Boolean(dispute && ["OPEN", "UNDER_REVIEW"].includes(dispute.status));
    if (!dispute && !allowOpen) return null;
    return (
      <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E1E8E3", borderRadius: 15, padding: 15, marginTop: 14 }}>
        <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>DISPUTE & SUPPORT</Text>
        {dispute ? <>
          <Text style={{ color: "#191F1C", fontSize: 16, fontWeight: "900", marginTop: 8 }}>{isActive ? "Dispute under review" : "Dispute resolved"}</Text>
          <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "800", marginTop: 5 }}>{dispute.status.replace(/_/g, " ")}</Text>
          <Text style={{ color: "#34453B", fontSize: 12, lineHeight: 19, marginTop: 9 }}>{dispute.reason}</Text>
          {dispute.messages.map((message) => <View key={message.id} style={{ backgroundColor: "#F4F7F5", borderRadius: 10, padding: 11, marginTop: 9 }}>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900" }}>{message.author.id === providerId ? (p.mode === "provider" ? "You" : "Service Provider") : (p.mode === "provider" ? "Customer" : "You")}</Text>
            <Text style={{ color: "#26372E", fontSize: 12, lineHeight: 18, marginTop: 4 }}>{message.body}</Text>
            <Text style={{ color: "#87948B", fontSize: 9, marginTop: 5 }}>{new Date(message.createdAt).toLocaleString()}</Text>
            {message.evidenceAssets?.map((asset, index) => <Pressable key={asset.id} accessibilityRole="button" accessibilityLabel={"View dispute evidence " + (index + 1) + ": " + asset.originalName} onPress={async () => {
              try {
                const result = await apiRequest<{url:string}>("/marketplace/media/" + asset.id + "/url", {}, true);
                await Linking.openURL(result.url);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not open dispute evidence.");
              }
            }} style={{ marginTop: 7 }}>
              <Text style={{ color: "#207E52", fontSize: 11, fontWeight: "800" }}>View evidence {index + 1} · {asset.originalName}</Text>
            </Pressable>)}
          </View>)}
          {!isActive && dispute.resolutionNote ? <View style={{ backgroundColor: "#E9F7EF", padding: 11, borderRadius: 10, marginTop: 10 }}>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900" }}>ANY SKILL RESOLUTION</Text>
            <Text style={{ color: "#26372E", fontSize: 12, lineHeight: 18, marginTop: 4 }}>{dispute.resolutionNote}</Text>
          </View> : null}
          {isActive ? <>
            <TextInput accessibilityLabel="Write a dispute response" value={disputeReplyDraft} onChangeText={setDisputeReplyDraft} placeholder="Add your response (at least 10 characters)..." multiline style={{ borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 11, padding: 12, minHeight: 76, textAlignVertical: "top", marginTop: 12, color: "#191F1C" }} />
            <Pressable accessibilityRole="button" accessibilityLabel="Attach dispute evidence" accessibilityState={{ disabled: uploadingDisputeEvidence || jobActionBusy || disputeEvidenceAssets.length >= 8 }} onPress={() => void pickDisputeEvidence()} disabled={uploadingDisputeEvidence || jobActionBusy || disputeEvidenceAssets.length >= 8} style={{ minHeight: 42, borderWidth: 1, borderColor: "#207E52", borderRadius: 10, alignItems: "center", justifyContent: "center", marginTop: 9, opacity: uploadingDisputeEvidence || jobActionBusy ? 0.5 : 1 }}>
              <Text style={{ color: "#207E52", fontWeight: "900", fontSize: 12 }}>{uploadingDisputeEvidence ? "Uploading evidence…" : "Attach evidence"}</Text>
            </Pressable>
            {disputeEvidenceAssets.map((asset) => <View key={asset.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 7 }}>
              <Text numberOfLines={1} style={{ color: "#59645E", fontSize: 10, flex: 1 }}>{asset.name}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={"Remove " + asset.name} disabled={uploadingDisputeEvidence || jobActionBusy} onPress={() => setDisputeEvidenceAssets((current) => current.filter((item) => item.id !== asset.id))}>
                <Text style={{ color: "#B42318", fontWeight: "900", padding: 6 }}>Remove</Text>
              </Pressable>
            </View>)}
            <Pressable accessibilityRole="button" accessibilityLabel="Send dispute response" accessibilityState={{ disabled: jobActionBusy || uploadingDisputeEvidence || disputeReplyDraft.trim().length < 10, busy: jobActionBusy }} disabled={jobActionBusy || uploadingDisputeEvidence || disputeReplyDraft.trim().length < 10} onPress={() => void replyToJobDispute(requestId, dispute.id)} style={{ backgroundColor: "#207E52", borderRadius: 11, minHeight: 46, alignItems: "center", justifyContent: "center", marginTop: 11, opacity: jobActionBusy || uploadingDisputeEvidence || disputeReplyDraft.trim().length < 10 ? 0.5 : 1 }}>
              <Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{jobActionBusy ? "Sending…" : "Send response"}</Text>
            </Pressable>
          </> : null}
        </> : <>
          <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 18, marginTop: 7 }}>If the submitted work is not complete or there is a serious issue, you can ask AnySkill to review it. The job remains paused while an open dispute is reviewed.</Text>
          <Pressable accessibilityRole="button" onPress={() => setDisputeFormOpen((current) => !current)} style={{ minHeight: 43, borderWidth: 1, borderColor: "#B42318", borderRadius: 10, alignItems: "center", justifyContent: "center", marginTop: 11 }}>
            <Text style={{ color: "#B42318", fontWeight: "900" }}>{disputeFormOpen ? "Close dispute form" : "Raise a dispute"}</Text>
          </Pressable>
          {disputeFormOpen ? <>
            <TextInput value={disputeReasonDraft} onChangeText={setDisputeReasonDraft} placeholder="Explain the issue (at least 20 characters)..." multiline style={{ borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 11, padding: 12, minHeight: 88, textAlignVertical: "top", marginTop: 10, color: "#191F1C" }} />
            <Pressable accessibilityRole="button" onPress={() => void pickDisputeEvidence()} disabled={uploadingDisputeEvidence || jobActionBusy || disputeEvidenceAssets.length >= 8} style={{ minHeight: 42, borderWidth: 1, borderColor: "#207E52", borderRadius: 10, alignItems: "center", justifyContent: "center", marginTop: 9, opacity: uploadingDisputeEvidence || jobActionBusy ? 0.5 : 1 }}>
              <Text style={{ color: "#207E52", fontWeight: "900", fontSize: 12 }}>{uploadingDisputeEvidence ? "Uploading evidence…" : "Attach evidence"}</Text>
            </Pressable>
            {disputeEvidenceAssets.map((asset) => <View key={asset.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 7 }}>
              <Text numberOfLines={1} style={{ color: "#59645E", fontSize: 10, flex: 1 }}>{asset.name}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={"Remove " + asset.name} disabled={uploadingDisputeEvidence || jobActionBusy} onPress={() => setDisputeEvidenceAssets((current) => current.filter((item) => item.id !== asset.id))}>
                <Text style={{ color: "#B42318", fontWeight: "900", padding: 6 }}>Remove</Text>
              </Pressable>
            </View>)}
            <Pressable accessibilityRole="button" disabled={jobActionBusy || uploadingDisputeEvidence || disputeReasonDraft.trim().length < 20} onPress={() => void openJobDispute(requestId)} style={{ backgroundColor: "#B42318", borderRadius: 11, minHeight: 46, alignItems: "center", justifyContent: "center", marginTop: 11, opacity: jobActionBusy || uploadingDisputeEvidence || disputeReasonDraft.trim().length < 20 ? 0.5 : 1 }}>
              <Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{jobActionBusy ? "Submitting…" : "Submit dispute"}</Text>
            </Pressable>
          </> : null}
        </>}
      </View>
    );
  };

  const submitCompletion = async (requestId: string) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      await apiRequest("/marketplace/requests/" + requestId + "/completion", {
        method: "POST", body: JSON.stringify({ notes: completionNotes.trim(), evidenceAssetIds: completionEvidenceAssets.map((asset) => asset.id) }),
      }, true);
      setNotice("Completion submitted. The Customer must review and approve it.");
      setCompletionNotes(""); setCompletionEvidenceAssets([]); await loadMyJobs();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit job completion."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const reviewCompletion = async (requestId: string, submissionId: string, approved: boolean) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{
        jobStatus:string;paymentStatus:string;finalAmountDue:string|null;providerPayoutAmount:string|null;
        platformCommissionAmount:string|null;paymentMode:string|null;
        paymentInitiation?:{success:boolean;status:string;message?:string;amount?:string};
      }>(
        `/marketplace/requests/${requestId}/completion/${submissionId}/decision`,
        { method: "POST", body: JSON.stringify({ approved, note: approved ? undefined : completionReviewNote.trim() }) },
        true,
      );
      const payment = result.paymentInitiation;
      setNotice(approved
        ? payment?.status === "PENDING_CONFIRMATION"
          ? `Completion approved. A charge of R ${Number(payment.amount ?? result.finalAmountDue ?? 0).toFixed(2)} was initiated against your saved Paystack card. Paystack confirmation is pending; the Service Provider's 90% payout follows successful confirmation.`
          : payment?.status === "PAYMENT_METHOD_REQUIRED" || payment?.status === "PAYMENT_METHOD_SELECTION_REQUIRED"
            ? `Completion approved and Service Provider earnings recorded, but payment was not started: ${payment.message ?? "Set a default saved Paystack card in your profile."}`
            : payment?.status === "FAILED"
              ? `Completion approved, but the saved-card charge could not be started: ${payment.message ?? "Please update your Paystack payment method and retry."}`
              : `Completion approved. Payment of R ${Number(result.finalAmountDue ?? 0).toFixed(2)} is still pending. The Service Provider's 90% share (R ${Number(result.providerPayoutAmount ?? 0).toFixed(2)}) and AnySkill's 10% commission (R ${Number(result.platformCommissionAmount ?? 0).toFixed(2)}) are recorded, but no debit or payout is confirmed yet.`
        : "Corrections requested. The Service Provider can update the work and resubmit.");
      setCompletionReviewNote("");
      await loadMyRequests();
      // Keep the completed journey open so the Customer can rate the Driver too.
    } catch (e) { setError(e instanceof Error ? e.message : "Could not review job completion."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const removeSavedCard = async (paymentMethodId: string) => {
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      await apiRequest("/marketplace/payment-methods/" + paymentMethodId, { method: "DELETE" }, true);
      await loadSavedPaymentMethods();
      setNotice("Saved card removed from AnySkill and its Paystack token cancellation was requested.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not remove the saved card."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const refreshPaymentStatus = async () => {
    await Promise.all([loadMyRequests(), loadSavedPaymentMethods()]);
    setNotice("Payment status refreshed.");
  };

  const retryCompletedJobPayment = async (requestId: string) => {
    if (jobActionInProgressRef.current) return;
    const activeMethods = savedPaymentMethods.filter((method) => method.status === "ACTIVE");
    const method = activeMethods.find((item) => item.isDefault) ?? (activeMethods.length === 1 ? activeMethods[0] : null);
    if (!method) {
      setError(activeMethods.length > 1
        ? "Choose a default saved card in Profile before retrying this payment."
        : "Add a saved card in Profile before retrying this payment.");
      return;
    }
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{ success: boolean; status: string; amount?: string; merchantPaymentId?: string }>(
        `/marketplace/requests/${requestId}/payment/paystack/saved-card`,
        { method: "POST", body: JSON.stringify({ paymentMethodId: method.id }) },
        true,
      );
      setNotice(result.status === "PENDING_CONFIRMATION"
        ? `Payment of R ${Number(result.amount ?? journeyScreen?.finalAmountDue ?? 0).toFixed(2)} was submitted to Paystack. Confirmation is pending; do not retry while it is being confirmed.`
        : result.status === "COMPLETE"
          ? "Paystack confirmed the payment."
          : "Payment status updated. Refresh to confirm the latest result.");
      await loadMyRequests();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not retry the completed job payment.");
      await loadMyRequests().catch(() => undefined);
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };

  // A Service Provider rating is available only after the API-backed request record confirms
  // completion. The request editor / Preview Request flow must never create a rating.
  const completedRequestAwaitingRating = p.mode === "seeker"
    && !!journeyScreen
    && journeyScreen.engagementStatus === "COMPLETED"
    && !journeyScreen.isCancelled
    && !journeyScreen.review
    && !ratedProviderRequestIdsRef.current.has(journeyScreen.requestId)
    && !dismissedRatingRequestIdsRef.current.has(journeyScreen.requestId)
    && myRequests.some((request) => request.id === journeyScreen.requestId
      && request.status !== "CANCELLED"
      && request.jobEngagement?.status === "COMPLETED"
      && !request.jobEngagement.review);

  useEffect(() => {
    if (!completedRequestAwaitingRating || !journeyScreen) {
      setRatingDraft(null);
      return;
    }
    setNotice("");
    setError("");
    setRatingDraft((current) => current?.requestId === journeyScreen.requestId ? current : {
      requestId: journeyScreen.requestId, skillRating: 5, platformRating: 5, comment: "",
    });
  }, [completedRequestAwaitingRating, journeyScreen?.requestId]);

  useEffect(() => {
    if (p.mode !== "provider") return;
    const completedJob = activeProviderJobId ? myJobs.find((job) => job.request.id === activeProviderJobId) : null;
    if (!completedJob || completedJob.status !== "COMPLETED" || completedJob.seekerReview || ratedSeekerRequestIdsRef.current.has(completedJob.request.id) || dismissedRatingRequestIdsRef.current.has(completedJob.request.id)) return;
    setNotice("");
    setError("");
    setSeekerRatingDraft((current) => current?.requestId === completedJob.request.id ? current : { requestId: completedJob.request.id, rating: 5, comment: "" });
  }, [p.mode, activeProviderJobId, myJobs, dismissedRatingRequestIds]);

  const submitProviderRating = async (requestId: string) => {
    if (!ratingDraft || ratingDraft.requestId !== requestId) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{success:boolean;review:{id:string;skillRating:number;platformRating:number;comment:string|null}}>("/marketplace/requests/" + requestId + "/rating", {
        method: "POST",
        body: JSON.stringify({
          skillRating: ratingDraft.skillRating,
          platformRating: ratingDraft.platformRating,
          comment: ratingDraft.comment.trim() || undefined,
        }),
      }, true);
      if (!result.success || !result.review?.id) throw new Error("AnySkill could not confirm that your rating was saved. Please try again.");
      ratedProviderRequestIdsRef.current.add(requestId);
      updateSeekerRequests((items) => items.map((item) => item.id === requestId && item.jobEngagement
        ? { ...item, jobEngagement: { ...item.jobEngagement, review: result.review } }
        : item));
      const nextUnratedRequest = findNextUnratedCompletedRequest(
        myRequestsRef.current,
        requestId,
        ratedProviderRequestIdsRef.current,
        dismissedRatingRequestIdsRef.current,
      );
      const nextJourney = buildSeekerJourney(nextUnratedRequest);
      if (nextJourney) {
        setJourneyScreen(nextJourney);
        setRatingDraft({ requestId: nextJourney.requestId, skillRating: 5, platformRating: 5, comment: "" });
        setNotice("Rating saved. Please rate your next completed service.");
      } else {
        setRatingDraft(null);
        setJourneyScreen(null);
        setNotice("Thank you for rating your Service Provider.");
        p.onBack();
      }
      // Do not reload here: an overlapping poll may still contain the pre-rating snapshot.
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit your Service Provider rating."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const submitSeekerRating = async (requestId: string) => {
    if (!seekerRatingDraft || seekerRatingDraft.requestId !== requestId) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{success:boolean;review:{id:string;rating:number;comment:string|null}}>("/marketplace/requests/" + requestId + "/seeker-rating", {
        method: "POST",
        body: JSON.stringify({ rating: seekerRatingDraft.rating, comment: seekerRatingDraft.comment.trim() || undefined }),
      }, true);
      if (!result.success || !result.review?.id) throw new Error("AnySkill could not confirm that your rating was saved. Please try again.");
      ratedSeekerRequestIdsRef.current.add(requestId);
      setSeekerRatingDraft(null);
      setActiveProviderJobId(null);
      updateProviderJobs((jobs) => jobs.map((job) => job.request.id === requestId
        ? { ...job, seekerReview: result.review }
        : job));
      setNotice("Thank you. Your rating of the Customer has been submitted.");
      // Do not reload here: an overlapping poll may still contain the pre-rating snapshot.
      p.onBack();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit your Customer rating."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const continueToReview = () => {
    setError(""); setNotice("");
    if (category.trim().length < 2) { setError("Choose the service you need before continuing."); return; }
    if (!isDrivingRequest && description.trim().length < 5) { setError("Describe the work so skilled people understand what you need."); return; }
    if (isDrivingRequest && !drivingServiceType) { setError("Choose Passenger / e-hailing, Delivery or Other driving."); return; }
    if (isDrivingRequest && (!pickupAddress.trim() || !pickupCoordinates || !destinationAddress.trim() || !destinationCoordinates)) { setError("Choose both a pickup address and a destination from the Google Maps suggestions."); return; }
    if (!isDrivingRequest && deliveryMode !== "REMOTE" && (requestLatitude == null || requestLongitude == null || !location.trim())) { setError("Choose a job location with a readable address. Use your current location or search for the job address."); return; }
    setTitle(isDrivingRequest ? "Driving trip" : description.trim().replace(/\\s+/g, " ").slice(0, 120));
    setReviewingRequest(true);
  };

  const selectJobCoordinates = async (latitude: number, longitude: number, fallbackLabel = formatGpsLocationLabel(latitude, longitude)): Promise<boolean> => {
    // Coordinates are authoritative: show the selected point immediately and
    // resolve its street address in the background.
    const resolutionId = ++jobLocationResolutionRef.current;
    const initialLabel = fallbackLabel.trim() || formatGpsLocationLabel(latitude, longitude);
    setError("");
    setRequestLatitude(latitude);
    setRequestLongitude(longitude);
    setLocation(initialLabel);
    setAddressSearch(initialLabel);
    setJobLocationSuggestions([]);
    setLocationBusy(false);
    void resolveJobLocationLabel(latitude, longitude).then((readableAddress) => {
      if (resolutionId !== jobLocationResolutionRef.current || !readableAddress.trim()) return;
      const label = readableAddress.trim();
      setLocation(label);
      setAddressSearch(label);
    }).catch(() => {
      // Keep the coordinates and GPS/saved-address fallback when no street
      // address is available (common in rural areas).
    });
    return true;
  };

  const useCurrentPickupLocation = async () => {
    setLocationBusy(true); setError(""); setNotice("");
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) throw new Error("Allow location access or search for your pickup address.");
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const label = await resolveJobLocationLabel(current.coords.latitude, current.coords.longitude);
      if (!label.trim()) throw new Error("We couldn't identify your current pickup address. Search for the address instead.");
      setPickupAddress(label);
      setPickupSearch(label);
      setPickupCoordinates({ latitude: current.coords.latitude, longitude: current.coords.longitude });
      setPickupSuggestions([]);
      pickupPlacesSessionToken.current = Crypto.randomUUID().replaceAll("-", "");
      setNotice("Your current location is selected as the pickup address. You can search to change it.");
    } catch (e) {
      setPickupAddress(""); setPickupSearch(""); setPickupCoordinates(null);
      setError(e instanceof Error ? e.message : "Could not get your current pickup location.");
    } finally { setLocationBusy(false); }
  };


  const selectTripAddress = async (placeId: string, target: "pickup" | "destination") => {
    const tokenRef = target === "pickup" ? pickupPlacesSessionToken : destinationPlacesSessionToken;
    try {
      setLocationBusy(true); setError("");
      const details = await apiRequest<PlaceDetails>("/marketplace/places/details/" + encodeURIComponent(placeId) + "?sessionToken=" + encodeURIComponent(tokenRef.current), {}, true);
      if (!details.label?.trim() || !Number.isFinite(details.latitude) || !Number.isFinite(details.longitude)) throw new Error("Google Maps did not return a complete address and location. Choose another suggestion.");
      if (target === "pickup") {
        setPickupAddress(details.label); setPickupSearch(details.label);
        setPickupCoordinates({ latitude: details.latitude, longitude: details.longitude });
        setPickupSuggestions([]);
        pickupPlacesSessionToken.current = Crypto.randomUUID().replaceAll("-", "");
      } else {
        setDestinationAddress(details.label); setDestinationSearch(details.label);
        setDestinationCoordinates({ latitude: details.latitude, longitude: details.longitude });
        setDestinationSuggestions([]);
        destinationPlacesSessionToken.current = Crypto.randomUUID().replaceAll("-", "");
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not select this trip address."); }
    finally { setLocationBusy(false); }
  };

  const selectJobPlace = async (placeId: string) => {
    setLocationBusy(true); setError("");
    try {
      const details = await apiRequest<PlaceDetails>("/marketplace/places/details/" + encodeURIComponent(placeId) + "?sessionToken=" + encodeURIComponent(jobLocationPlacesSessionToken.current), {}, true);
      if (!details.label?.trim() || !Number.isFinite(details.latitude) || !Number.isFinite(details.longitude)) {
        throw new Error("The selected place did not return a precise location. Please choose another suggestion.");
      }
      setRequestLatitude(details.latitude);
      setRequestLongitude(details.longitude);
      setLocation(details.label);
      setAddressSearch(details.label);
      setJobLocationSuggestions([]);
      setEditingLocation(false);
      jobLocationPlacesSessionToken.current = Crypto.randomUUID().replaceAll("-", "");
      setNotice("Service location selected.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not select that service location.");
    } finally { setLocationBusy(false); }
  };

  const pickRequestImages = async (source: "library" | "camera" = "library") => {
    if (requestImageAssets.length >= 5) { setError("You can attach up to 5 related images."); return; }
    const permission = source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError(source === "camera"
        ? "Allow camera access to take a service photo."
        : "Allow photo-library access to attach request images.");
      return;
    }
    const result = source === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"], allowsMultipleSelection: true,
          selectionLimit: 5 - requestImageAssets.length, quality: 0.85,
        });
    if (result.canceled) return;
    setUploadingRequestImages(true); setError(""); setNotice("");
    try {
      for (const asset of result.assets) {
        // Match the native File upload transport used by onboarding. React
        // Native fetch(FormData) was failing before Cloudinary returned a response.
        // Expo's File API is native-only. On web, ImagePicker supplies a
        // browser File (or a blob URL), so upload that Blob with browser FormData.
        const browserBlob = Platform.OS === "web"
          ? (asset.file ?? await (await fetch(asset.uri)).blob())
          : null;
        const file = Platform.OS === "web" ? null : new File(asset.uri);
        const fileName = asset.fileName ?? file?.name ?? "service-request-image.jpg";
        const fileSize = browserBlob?.size ?? file?.size ?? asset.fileSize ?? 0;
        const extension = fileName.split(".").pop()?.toLowerCase();
        const extensionMime: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
        const mime = [browserBlob?.type, file?.type, asset.mimeType, extensionMime[extension ?? ""]]
          .map((value) => value?.toLowerCase().split(";")[0]?.trim())
          .find((value) => value && ["image/jpeg", "image/png", "image/webp"].includes(value));
        if (!mime) throw new Error("Only JPEG, PNG and WebP images are supported.");
        if (!Number.isFinite(fileSize) || fileSize < 1) throw new Error("The selected image could not be read.");
        if (fileSize > 10 * 1024 * 1024) throw new Error("Each image must be no larger than 10 MB.");

        const reservation = await apiRequest<{
          assetId: string; cloudName: string; apiKey: string; timestamp: number;
          signature: string; publicId: string; assetFolder: string; maxBytes: number;
        }>("/marketplace/media/uploads", {
          method: "POST",
          body: JSON.stringify({ fileName, contentType: mime, sizeBytes: fileSize, purpose: "SERVICE_REQUEST_IMAGE" }),
        }, true);
        if (fileSize > reservation.maxBytes) throw new Error("The selected image exceeds the 10 MB upload limit.");
        if (!reservation.cloudName?.trim() || !reservation.apiKey?.trim() || !reservation.signature?.trim()) {
          throw new Error("The secure upload configuration is incomplete. Please contact support.");
        }

        const uploadUrl = `https://api.cloudinary.com/v1_1/${reservation.cloudName}/image/upload`;
        const uploadParameters = {
          api_key: reservation.apiKey,
          timestamp: String(reservation.timestamp),
          signature: reservation.signature,
          public_id: reservation.publicId,
          folder: reservation.assetFolder,
          type: "authenticated",
          overwrite: "false",
          unique_filename: "false",
          use_filename: "false",
        };
        let uploadStatus: number;
        let uploadBody: string;
        if (Platform.OS === "web") {
          const form = new FormData();
          form.append("file", browserBlob as Blob, fileName);
          Object.entries(uploadParameters).forEach(([key, value]) => form.append(key, value));
          const response = await fetch(uploadUrl, { method: "POST", body: form });
          uploadStatus = response.status;
          uploadBody = await response.text();
        } else {
          const response = await file!.upload(uploadUrl, {
            httpMethod: "POST",
            uploadType: UploadType.MULTIPART,
            fieldName: "file",
            mimeType: mime,
            parameters: uploadParameters,
          });
          uploadStatus = response.status;
          uploadBody = response.body;
        }
        if (uploadStatus < 200 || uploadStatus >= 300) {
          let detail = "";
          try {
            const parsed = JSON.parse(uploadBody) as { error?: { message?: string } };
            detail = parsed.error?.message ?? "";
          } catch {
            detail = uploadBody;
          }
          throw new Error(detail || `Cloudinary rejected the upload (HTTP ${uploadStatus}). Please try again.`);
        }

        await apiRequest("/marketplace/media/uploads/confirm", {
          method: "POST", body: JSON.stringify({ assetId: reservation.assetId }),
        }, true);
        setRequestImageAssets((current) => [...current, {
          id: reservation.assetId, name: fileName, uri: asset.uri, contentType: mime, sizeBytes: fileSize,
        }]);
      }
      setNotice("Related images uploaded securely.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not upload request images."); }
    finally { setUploadingRequestImages(false); }
  };

  const submitRequest = async () => {
    if (requestSubmissionInProgressRef.current) return;
    setError(""); setNotice(""); setVerificationPrompt(false);
    if (matchingRequest || journeyScreen || hasActiveSeekerRequest) {
      setError("You already have an active service request. Continue with your existing service instead.");
      return;
    }
    if (!isDrivingRequest && description.trim().length < 5) { setError("Describe the work so skilled people understand what you need."); return; }
    if (category.trim().length < 2) { setError("Choose a skill from the suggestions or use Add skill before publishing."); return; }
    if (isDrivingRequest && !["PASSENGER_E_HAILING", "DELIVERY", "OTHER"].includes(drivingServiceType)) { setError("Choose Passenger, Delivery or Other as the Driving service type before publishing."); return; }
    if (isDrivingRequest && (!pickupAddress.trim() || !pickupCoordinates || !destinationAddress.trim() || !destinationCoordinates)) { setError("Choose both a pickup address and a destination from the Google Maps suggestions."); return; }
    if (!isDrivingRequest && deliveryMode !== "REMOTE" && (requestLatitude == null || requestLongitude == null || !location.trim())) { setError("Choose a job location with a readable address. Use your current location or search for the job address."); return; }
    if (uploadingRequestImages) { setError("Wait for the images to finish uploading."); return; }
    requestSubmissionInProgressRef.current = true;
    setBusy(true);
    try {
      // Refresh from the API at the point of submission; do not rely on the
      // card list loaded when this screen first opened.
      const currentPaymentMethods = await apiRequest<SavedPaymentMethod[]>("/marketplace/payment-methods", {}, true);
      setSavedPaymentMethods(currentPaymentMethods);
      if (!currentPaymentMethods.some((method) => method.status === "ACTIVE")) {
        throw new Error("Add and verify a saved card in Profile before submitting a service request.");
      }

      const published = await apiRequest<{
        id: string; title: string; skillCategory: string; location: string | null; createdAt: string; matchingStartedAt: string;
        matching?: { notified?: number; wave?: number; exhausted?: boolean };
      }>("/marketplace/requests", {
        method: "POST",
        body: JSON.stringify({
          title: isDrivingRequest ? "Driving trip" : (description.trim().replace(/\\s+/g, " ").slice(0, 120) || displaySkillName(category)), skillCategory: category.trim(), description: description.trim(), ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
          ...(isDrivingRequest ? { drivingServiceType, location: destinationAddress, latitude: destinationCoordinates?.latitude, longitude: destinationCoordinates?.longitude, pickupLocation: pickupAddress, pickupLatitude: pickupCoordinates?.latitude, pickupLongitude: pickupCoordinates?.longitude, destinationLocation: destinationAddress, destinationLatitude: destinationCoordinates?.latitude, destinationLongitude: destinationCoordinates?.longitude, searchRadiusKm } : deliveryMode !== "REMOTE" && location.trim() ? { location: location.trim() } : {}),
          ...(!isDrivingRequest && deliveryMode !== "REMOTE" && requestLatitude != null && requestLongitude != null ? { latitude: requestLatitude, longitude: requestLongitude, searchRadiusKm } : {}), deliveryMode: isDrivingRequest ? "ONSITE" : deliveryMode,
          ...(requestImageAssets.length ? { imageAssetIds: requestImageAssets.map((asset) => asset.id) } : {}),
        }),
      }, true);
      explicitlyOpenedSeekerRequestIdRef.current = null;
      setReviewingRequest(false);
      setMatchingRequest({
        id: published.id, title: published.title, skillCategory: published.skillCategory,
        location: published.location, deliveryMode, createdAt: published.matchingStartedAt, notified: published.matching?.notified ?? 0, wave: published.matching?.wave ?? 1, exhausted: published.matching?.exhausted ?? false,
      });
      autoJobLocationAttemptedRef.current = false; setTitle(""); setCategory(""); setDrivingServiceType(""); setSkillQuery(""); setDescription(""); setInstructions(""); setLocation(""); setRequestLatitude(null); setRequestLongitude(null); setPickupSearch(""); setDestinationSearch(""); setPickupAddress(""); setPickupCoordinates(null); setDestinationAddress(""); setDestinationCoordinates(null); setPickupSuggestions([]); setDestinationSuggestions([]); setSearchRadiusKm(10); setRequestImageAssets([]);
      await loadMyRequests();
      setNotice("Your service request has been published.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not submit your request.";
      setError(message);
      if (message.toLowerCase().includes("identity verification")) setVerificationPrompt(true);
    } finally {
      requestSubmissionInProgressRef.current = false;
      setBusy(false);
    }
  };

  const loadProviderProfile = useCallback(async () => {
    try {
      const profile = await apiRequest<{ isAvailable: boolean } | null>("/marketplace/provider-profile", {}, true);
      setProviderAvailable(profile?.isAvailable ?? false);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load Service Provider availability."); }
  }, []);
  async function loadHomeLocation() {
    try {
      const home = await apiRequest<{homeLocationLabel:string|null;homeLatitude:number|null;homeLongitude:number|null}>("/profile/location/home", {}, true);
      setSavedHomeLocation(home);
    } catch { setSavedHomeLocation(null); }
  }

  const useCurrentJobLocation = async () => {
    setLocationBusy(true); setError(""); setNotice("");
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) throw new Error("Allow location access to automatically fill this service location, or search for another address.");

      // Prefer a recent device fix so the form can populate immediately. A
      // fresh GPS fix is requested afterwards to improve accuracy if needed.
      const cached = await Location.getLastKnownPositionAsync({ maxAge: 300000, requiredAccuracy: 150 });
      if (cached) {
        await selectJobCoordinates(cached.coords.latitude, cached.coords.longitude);
        setEditingLocation(false);
        setNotice("Your current location is filled in. You can edit it or search for a different service address.");
        setLocationBusy(false);
      }

      try {
        const fresh = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!cached
          || Math.abs(fresh.coords.latitude - cached.coords.latitude) > 0.00005
          || Math.abs(fresh.coords.longitude - cached.coords.longitude) > 0.00005) {
          await selectJobCoordinates(fresh.coords.latitude, fresh.coords.longitude);
        }
        setEditingLocation(false);
        setNotice("Your current location is filled in. You can edit it or search for a different service address.");
      } catch (freshError) {
        if (!cached) throw freshError;
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not read current location. You can still search for an address."); }
    finally { setLocationBusy(false); }
  };

  useEffect(() => {
    if (p.mode !== "seeker" || matchingRequest || reviewingRequest || isDrivingRequest
      || deliveryMode === "REMOTE" || requestLatitude != null || addressSearch.trim()
      || autoJobLocationAttemptedRef.current) return;
    autoJobLocationAttemptedRef.current = true;
    void useCurrentJobLocation();
  }, [p.mode, matchingRequest?.id, reviewingRequest, isDrivingRequest, deliveryMode, requestLatitude, addressSearch]);

  const useSavedHomeLocation = async () => {
    if (savedHomeLocation?.homeLatitude == null || savedHomeLocation?.homeLongitude == null) {
      setError("Save a Home Location with GPS coordinates in your Profile first."); return;
    }
    const selected = await selectJobCoordinates(
      savedHomeLocation.homeLatitude,
      savedHomeLocation.homeLongitude,
      savedHomeLocation.homeLocationLabel || formatGpsLocationLabel(savedHomeLocation.homeLatitude, savedHomeLocation.homeLongitude),
    );
    if (!selected) return;
    // Keep the coordinate-derived address resolution; the saved label is only
    // a temporary fallback and must not overwrite a more complete street address.
    setJobLocationSuggestions([]);
    setEditingLocation(false);
    setNotice("Saved Home Location selected as this job's location.");
  };

  const loadMyJobs = useCallback(async () => {
    const loadVersion = ++providerJobsLoadVersionRef.current;
    try {
      const requestStartedAt = Date.now();
      const currentRequestId = activeProviderJobId ?? providerSelectionWatch?.requestId ?? null;
      const requestIdQuery = currentRequestId ? "?requestId=" + encodeURIComponent(currentRequestId) : "";
      // This endpoint is request-scoped. Do not deduplicate concurrent calls
      // under the single "providerJobs" cache key: a refresh for request A
      // must never receive the response for request B.
      const result = await apiRequest<ProviderJob[]>("/marketplace/my-jobs/updates" + requestIdQuery, {}, true);
      if (loadVersion !== providerJobsLoadVersionRef.current) return;
      const receivedAt = Date.now();
      const serverNow = result.find((item) => item.serverNow)?.serverNow;
      if (serverNow) setClockOffsetMs(Date.parse(serverNow) - (requestStartedAt + receivedAt) / 2);
      updateProviderJobs((current) => JSON.stringify(current) === JSON.stringify(result) ? current : result);
      setProviderJobsLoaded(true);
    } catch (e) {
      if (loadVersion !== providerJobsLoadVersionRef.current) return;
      // Once a server-confirmed job stage is on screen, a temporary refresh
      // failure must not replace it with the initial restore/loading screen.
      // Keep the last complete snapshot visible and report the refresh error.
      setError(e instanceof Error ? e.message : "Could not refresh selected jobs.");
    }
  }, [activeProviderJobId, providerSelectionWatch?.requestId, updateProviderJobs]);

  const loadMyJobUpdates = useCallback(async () => {
    if (providerJobUpdatesInFlightRef.current) return;
    const requestVersion = ++providerJobUpdatesVersionRef.current;
    providerJobUpdatesInFlightRef.current = requestVersion;
    const requestStartedAt = Date.now();
    const currentRequestId = activeProviderJobId ?? providerSelectionWatch?.requestId ?? null;
    const requestIdQuery = currentRequestId ? "?requestId=" + encodeURIComponent(currentRequestId) : "";
    try {
      const updates = await apiRequest<ProviderJob[]>("/marketplace/my-jobs/updates" + requestIdQuery, {}, true);
      if (requestVersion !== providerJobUpdatesVersionRef.current) return;
      const currentJobs = myJobsRef.current;
      const currentByRequestId = new Map(currentJobs.map((job) => [job.request.id, job]));
      if (updates.some((job) => !currentByRequestId.has(job.request.id))) {
        await loadMyJobs();
        return;
      }
      const receivedAt = Date.now();
      const serverNow = updates.find((item) => item.serverNow)?.serverNow;
      if (serverNow) setClockOffsetMs(Date.parse(serverNow) - (requestStartedAt + receivedAt) / 2);
      const updateByRequestId = new Map(updates.map((job) => [job.request.id, job]));
      const merged = currentJobs.map((current) => {
        const updated = updateByRequestId.get(current.request.id);
        if (!updated) return current;
        const { seeker: updatedSeeker, ...updatedFields } = updated;
        const seeker = updatedSeeker ?? current.seeker;
        return {
          ...current,
          ...updatedFields,
          request: { ...current.request, ...updated.request },
          ...(seeker ? { seeker } : {}),
        };
      });
      updateProviderJobs((current) => JSON.stringify(current) === JSON.stringify(merged) ? current : merged);
    } catch (e) {
      if (requestVersion === providerJobUpdatesVersionRef.current) {
        setError(e instanceof Error ? e.message : "Could not refresh selected job updates.");
      }
    } finally {
      if (providerJobUpdatesInFlightRef.current === requestVersion) {
        providerJobUpdatesInFlightRef.current = 0;
      }
    }
  }, [activeProviderJobId, providerSelectionWatch?.requestId, loadMyJobs, updateProviderJobs]);

  const cancelProviderJob = (requestId: string, title: string) => {
    Alert.alert("Cancel selected service?", `Are you sure you want to cancel "${title}"? The Customer will be notified and can find another Service Provider.`, [
      { text: "Keep service", style: "cancel" },
      { text: "Cancel service", style: "destructive", onPress: () => {
        void apiRequest("/marketplace/requests/" + requestId + "/provider-cancel", { method: "POST" }, true)
          .then(() => {
            setActiveProviderJobId(null);
            updateProviderJobs((jobs) => jobs.filter((item) => item.request.id !== requestId));
            setNotice("Service cancelled. You are back on your Service Provider Home screen.");
            p.onBack();
          })
          .catch((e) => setError(e instanceof Error ? e.message : "Could not cancel this service."));
      } },
    ]);
  };

  const markProviderEnRoute = async (requestId: string): Promise<boolean> => {
    if (jobActionBusy) return false;
    if (jobActionInProgressRef.current) return false;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    let locationTrackingStarted = false;
    try {
      // Obtain a fresh, accurate GPS fix before confirming departure. This keeps
      // the Customer's first live-location update tied to the actual trip.
      const position = await getInitialProviderLocation();
      // Mark departure first: the API only accepts GPS updates for an
      // explicitly en-route service when the Service Provider is offline for matching.
      const result = await apiRequest<{success:boolean;requestId:string;providerEnRouteAt:string}>(
        "/marketplace/requests/" + requestId + "/provider-en-route",
        { method: "POST" }, true,
      );
      if (!result.success || result.requestId !== requestId || !result.providerEnRouteAt) {
        throw new Error("AnySkill did not confirm your departure status. Refresh the service and try again.");
      }
      updateProviderJobs((jobs) => jobs.map((job) => job.request.id === requestId
        ? { ...job, providerEnRouteAt: result.providerEnRouteAt }
        : job));
      await startProviderLocationUpdates();
      locationTrackingStarted = true;
      await apiRequest("/marketplace/provider-location/live", {
        method: "POST",
        body: JSON.stringify({
          latitude: Number(position.coords.latitude.toFixed(7)),
          longitude: Number(position.coords.longitude.toFixed(7)),
          accuracyM: Number(position.coords.accuracy?.toFixed(1)),
        }),
      }, true);
      setNotice("The Customer has been notified. Live location sharing is now active for this service.");
      return true;
    } catch (e) {
      if (locationTrackingStarted) {
        try { await stopProviderLocationUpdates(); } catch { /* Keep the original departure error. */ }
      }
      setError(e instanceof Error ? e.message : "Could not confirm that you are coming.");
      return false;
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };

  const markProviderArrived = async (requestId: string) => {
    if (jobActionBusy) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{success:boolean;requestId:string;providerArrivedAt:string}>(
        "/marketplace/requests/" + requestId + "/provider-arrived",
        { method: "POST" }, true,
      );
      if (!result.success || result.requestId !== requestId || !result.providerArrivedAt) {
        throw new Error("AnySkill did not confirm your arrival. Refresh the service and try again.");
      }
      updateProviderJobs((jobs) => jobs.map((job) => job.request.id === requestId
        ? { ...job, providerArrivedAt: result.providerArrivedAt }
        : job));
      const arrivedJob = myJobs.find((job) => job.request.id === requestId);
      const remote = arrivedJob?.request.deliveryMode === "REMOTE";
      const drivingTrip = arrivedJob?.request.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving";
      setNotice(drivingTrip
        ? "Your pickup arrival has been sent to the Customer. Wait for their confirmation before starting the trip."
        : remote
          ? "Your remote readiness has been sent to the Customer. Wait for confirmation before starting the assessment or work."
          : "Your arrival report has been sent to the Customer. Wait for them to confirm before starting the assessment.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not confirm your arrival.");
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };

  const markDrivingDestinationArrived = async (requestId: string) => {
    if (jobActionBusy) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{success:boolean;requestId:string;providerDestinationArrivedAt:string}>(
        "/marketplace/requests/" + requestId + "/driving/destination-arrived",
        { method: "POST" }, true,
      );
      if (!result.success || result.requestId !== requestId || !result.providerDestinationArrivedAt) {
        throw new Error("AnySkill did not confirm destination arrival. Refresh the trip and try again.");
      }
      await loadMyJobs();
      setNotice("Destination arrival reported. Waiting for the Customer to confirm trip completion.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not confirm destination arrival.");
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };

  const startAssessment = async (requestId: string) => {
    if (jobActionBusy) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{success:boolean;requestId:string;assessmentStartedAt:string}>(
        "/marketplace/requests/" + requestId + "/assessment/start",
        { method: "POST" },
        true,
      );
      if (!result.success || result.requestId !== requestId || !result.assessmentStartedAt) {
        throw new Error("AnySkill did not confirm that the assessment has started. Refresh the service and try again.");
      }
      updateProviderJobs((jobs) => jobs.map((job) => job.request.id === requestId
        ? { ...job, assessmentStartedAt: result.assessmentStartedAt }
        : job));
      setAssessmentDraftSaveStatus("Not saved yet");
      setAssessmentDraftAutosaveEnabled(true);
      setNotice("Assessment started. Record your findings and estimated hours below.");
      await loadMyJobs();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the assessment.");
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };

  const confirmProviderArrival = async (requestId: string) => {
    if (jobActionBusy) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{success:boolean;requestId:string;seekerArrivalConfirmedAt:string}>(
        "/marketplace/requests/" + requestId + "/confirm-provider-arrival",
        { method: "POST" }, true,
      );
      if (!result.success || result.requestId !== requestId || !result.seekerArrivalConfirmedAt) {
        throw new Error("AnySkill could not record your arrival confirmation. Refresh and try again.");
      }
      setJourneyScreen((current) => current?.requestId === requestId
        ? { ...current, seekerArrivalConfirmedAt: result.seekerArrivalConfirmedAt }
        : current);
      setNotice(journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving"
        ? "Pickup confirmed. Your Driver can begin the trip."
        : journeyScreen?.deliveryMode === "REMOTE"
          ? "Service Provider readiness confirmed. The assessment or agreed work can now begin."
          : "Service Provider arrival confirmed. The assessment can now begin.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not confirm Service Provider arrival.");
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };

  const openProviderNavigation = async (requestId: string, latitude: number, longitude: number) => {
    const url = "https://www.google.com/maps/dir/?api=1&destination=" + latitude + "," + longitude + "&travelmode=driving";
    try {
      await Linking.openURL(url);
      setNavigationOpenedRequestIds((ids) => ids.includes(requestId) ? ids : [...ids, requestId]);
    } catch {
      setError("Could not open your navigation application.");
    }
  };

  const persistAssessmentDraft = async (requestId: string) => {
    const hours = Number(estimateHours);
    const estimatedHours = Number.isFinite(hours) && hours >= 0.25 ? hours : null;
    const result = await apiRequest<{success:boolean;requestId:string}>(
      "/marketplace/requests/" + requestId + "/assessment/draft",
      { method: "PATCH", body: JSON.stringify({ estimatedHours, notes: estimateNotes }) },
      true,
    );
    if (!result.success || result.requestId !== requestId) throw new Error("Assessment draft could not be saved. Please try again.");
    setAssessmentDraftSaveStatus("Saved");
  };

  const updateAssessmentStage = async (requestId: string, action: "start" | "complete", assessmentAlreadyCompleted = false) => {
    if (jobActionBusy) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError(""); setNotice("");
    try {
      if (action === "complete") {
        const hours = Number(estimateHours);
        if (!estimateHours || !Number.isFinite(hours) || hours < 1) {
          setError("Select the estimated work hours before marking the assessment done.");
          return;
        }
        if (estimateNotes.trim().length < 10) {
          setError("Add your assessment findings before marking the assessment done (at least 10 characters).");
          return;
        }
        // Draft saving is only valid before assessment completion. If the
        // completion call succeeded but estimate submission failed, or the
        // Customer requested a revision, submit the current values directly.
        if (!assessmentAlreadyCompleted) await persistAssessmentDraft(requestId);
      }
      if (action === "start") {
        const result = await apiRequest<{success:boolean;requestId:string;assessmentStartedAt?:string}>(
          "/marketplace/requests/" + requestId + "/assessment/start",
          { method: "POST" }, true,
        );
        if (!result.success || result.requestId !== requestId || !result.assessmentStartedAt) {
          throw new Error("The assessment stage was not confirmed. Refresh and try again.");
        }
        updateProviderJobs((jobs) => jobs.map((job) => job.request.id !== requestId ? job : { ...job, assessmentStartedAt: result.assessmentStartedAt! }));
        setNotice("Assessment started. The Customer has been notified.");
      } else {
        if (!assessmentAlreadyCompleted) {
          const result = await apiRequest<{success:boolean;requestId:string;assessmentCompletedAt?:string}>(
            "/marketplace/requests/" + requestId + "/assessment/complete",
            { method: "POST" }, true,
          );
          if (!result.success || result.requestId !== requestId || !result.assessmentCompletedAt) {
            throw new Error("The assessment stage was not confirmed. Refresh and try again.");
          }
          updateProviderJobs((jobs) => jobs.map((job) => job.request.id !== requestId ? job : { ...job, assessmentCompletedAt: result.assessmentCompletedAt! }));
        }
        const hours = Number(estimateHours);
        await apiRequest(`/marketplace/requests/${requestId}/estimate`, {
          method: "POST",
          body: JSON.stringify({ estimatedHours: hours, notes: estimateNotes.trim() }),
        }, true);
        setAssessmentDraftAutosaveEnabled(false);
        setEstimateNotes("");
        setNotice("Assessment and estimate submitted. The Customer has been notified to review and approve the final price.");
      }
      await loadMyJobs();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the assessment.");
    } finally {
      jobActionInProgressRef.current = false;
      setJobActionBusy(false);
    }
  };

  const cancelSeekerJourney = (requestId: string, title: string) => {
    Alert.alert("Cancel selected Service Provider?", `Are you sure you want to cancel "${title}"? The Service Provider will be notified and you can find another Service Provider.`, [
      { text: "Keep service", style: "cancel" },
      { text: "Cancel service", style: "destructive", onPress: () => {
        void apiRequest("/marketplace/requests/" + requestId + "/cancel", { method: "POST" }, true)
          .then(async () => {
            setJourneyScreen(null);
            await loadMyRequests();
            setNotice("Service cancelled. You can now match with another Service Provider.");
            p.onBack();
          })
          .catch((e) => setError(e instanceof Error ? e.message : "Could not cancel this service."));
      } },
    ]);
  };

  useEffect(() => {
    if (p.mode !== "provider") {
      assessmentDraftHydratedRequestIdRef.current = null;
      return;
    }
    const activeJob = myJobs.find((job) => job.request.id === activeProviderJobId);
    if (!activeJob || assessmentDraftHydratedRequestIdRef.current === activeJob.request.id) return;
    assessmentDraftHydratedRequestIdRef.current = activeJob.request.id;
    const restoredHours = activeJob.assessmentDraftHours ?? (activeJob.status === "ESTIMATE_REJECTED" ? activeJob.estimatedHours : null);
    setEstimateHours(restoredHours == null ? "" : String(Number(restoredHours)));
    setEstimateHoursDropdownOpen(false);
    setEstimateNotes(activeJob.assessmentDraftNotes ?? (activeJob.status === "ESTIMATE_REJECTED" ? activeJob.estimateNotes ?? "" : ""));
    setAssessmentDraftSaveStatus(activeJob.assessmentDraftUpdatedAt ? "Draft restored" : activeJob.status === "ESTIMATE_REJECTED" ? "Previous estimate restored" : "Not saved yet");
    setAssessmentDraftAutosaveEnabled(activeJob.status === "ASSESSMENT_PENDING" && !!activeJob.assessmentStartedAt && !activeJob.assessmentCompletedAt);
  }, [p.mode, myJobs, activeProviderJobId]);

  useEffect(() => {
    if (p.mode !== "provider" || !activeProviderJobId || !assessmentDraftAutosaveEnabled) return;
    const timer = setTimeout(() => {
      const hours = Number(estimateHours);
      const estimatedHours = Number.isFinite(hours) && hours >= 0.25 ? hours : null;
      setAssessmentDraftSaveStatus("Saving…");
      void apiRequest<{success:boolean;assessmentDraftUpdatedAt:string}>(
        "/marketplace/requests/" + activeProviderJobId + "/assessment/draft",
        { method: "PATCH", body: JSON.stringify({ estimatedHours, notes: estimateNotes }) },
        true,
      ).then((result) => {
        if (result.success) setAssessmentDraftSaveStatus("Saved " + new Date(result.assessmentDraftUpdatedAt).toLocaleTimeString());
      }).catch(() => setAssessmentDraftSaveStatus("Save failed — check your connection"));
    }, 700);
    return () => clearTimeout(timer);
  }, [p.mode, activeProviderJobId, assessmentDraftAutosaveEnabled, estimateHours, estimateNotes]);

  useEffect(() => {
    if (p.mode !== "provider") return;
    hasLoadedIncomingRequestsRef.current = p.initialProviderRequests != null;
    if (p.initialProviderRequests == null) void loadRequests();
    void loadProviderProfile();
    // The selected engagement was already fetched before navigation when
    // initialProviderJobs is present; reuse it for the first render.
    if (p.initialProviderJobs == null) void loadMyJobs();

    // One shared refresh loop replaces the former overlapping 3s / 8s / 12s
    // requests. Check more often only while a just-accepted offer is resolving.
    const refreshMs = providerSelectionWatch ? 5000 : 12000;
    const refreshWorkspace = () => {
      if (AppState.currentState !== "active") return;
      void loadRequests();
      void loadMyJobUpdates();
    };
    let refreshIncoming: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!refreshIncoming) refreshIncoming = setInterval(refreshWorkspace, refreshMs);
    };
    const stopPolling = () => {
      if (refreshIncoming) clearInterval(refreshIncoming);
      refreshIncoming = null;
    };
    if (AppState.currentState === "active") startPolling();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        refreshWorkspace();
        startPolling();
      } else {
        stopPolling();
      }
    });
    return () => {
      providerJobUpdatesVersionRef.current += 1;
      providerJobsLoadVersionRef.current += 1;
      subscription.remove();
      stopPolling();
    };
  }, [p.mode, p.initialProviderRequests == null, p.initialProviderJobs == null, loadRequests, loadProviderProfile, loadMyJobs, loadMyJobUpdates, providerSelectionWatch?.responseId]);

  // Activities can reopen any server-confirmed active engagement. This is a
  // navigation action only; dismissing the modal never changes job status.
  useEffect(() => {
    if (p.mode !== "provider" || !p.initialProviderJobId) return;
    const selectedJob = myJobs.find((job) => job.request.id === p.initialProviderJobId);
    if (!selectedJob) return;
    setDismissedActiveJobIds((ids) => ids.filter((id) => id !== selectedJob.request.id));
    setActiveProviderJobId(selectedJob.request.id);
    p.onProviderJobOpened?.();
  }, [p.mode, p.initialProviderJobId, p.onProviderJobOpened, myJobs]);

  const isDrivingTripInProgress = (job: ProviderJob) =>
    job.request.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving"
    && job.status === "IN_PROGRESS"
    && !!job.workStartedAt;

  const providerHasEnRouteJob = myJobs.some((job) => !!job.providerEnRouteAt
    && (!job.seekerArrivalConfirmedAt || isDrivingTripInProgress(job))
    && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS"].includes(job.status));

  const providerHasConfirmedArrival = myJobs.some((job) => !!job.seekerArrivalConfirmedAt && job.request.skillCategory.trim().toLocaleLowerCase("en-ZA") !== "driving" && !isDrivingTripInProgress(job));

  // Native background GPS tracking outlives this screen's foreground watcher.
  // Standard services stop sharing after arrival confirmation; Driving keeps sharing through pickup and the complete trip.
  useEffect(() => {
    if (p.mode !== "provider") return;
    const confirmedJourney = myJobs.some((job) => !!job.seekerArrivalConfirmedAt && job.request.skillCategory.trim().toLocaleLowerCase("en-ZA") !== "driving" && !isDrivingTripInProgress(job));
    if (confirmedJourney) {
      // This is an internal lifecycle transition, not a user-facing status.
      // The OS task is stopped silently; the service workflow continues normally.
      void stopProviderLocationUpdates().catch((e) => {
        console.error("[AnySkill location] Could not stop updates after arrival confirmation", e);
      });
    }
  }, [p.mode, myJobs]);

  useEffect(() => {
    if (p.mode !== "provider" || Platform.OS !== "web" || providerHasConfirmedArrival || (!providerAvailable && !providerHasEnRouteJob)) return;

    let active = true;
    let nativeSubscription: Location.LocationSubscription | null = null;
    let browserWatchId: number | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let publishing = false;
    let acquiring = false;

    type LiveCoordinates = {
      latitude: number;
      longitude: number;
      accuracy: number | null;
    };

    const publishLocation = async (coords: LiveCoordinates) => {
      if (!active || publishing) return;
      if (
        !Number.isFinite(coords.latitude) ||
        !Number.isFinite(coords.longitude) ||
        coords.accuracy == null ||
        !Number.isFinite(coords.accuracy) ||
        coords.accuracy > 50
      ) {
        if (active) setError("Waiting for a more accurate GPS reading. Keep location enabled and try again.");
        return;
      }

      publishing = true;
      console.info("[AnySkill location] Posting foreground GPS fix", {
        accuracyMetres: Number(coords.accuracy.toFixed(1)),
      });
      try {
        const result = await apiRequest("/marketplace/provider-location/live", {
          method: "POST",
          body: JSON.stringify({
            latitude: Number(coords.latitude.toFixed(7)),
            longitude: Number(coords.longitude.toFixed(7)),
            accuracyM: Number(coords.accuracy.toFixed(1)),
          }),
        }, true);
        console.info("[AnySkill location] Foreground location API request succeeded", result);
      } catch (e) {
        console.error("[AnySkill location] Foreground location API request failed", e);
        // The next GPS callback or heartbeat retries with a fresh location.
        if (active) setError(e instanceof Error ? e.message : "Live location update failed. Retrying automatically.");
      } finally {
        publishing = false;
      }
    };

    const publishBrowserPosition = (position: GeolocationPosition) => {
      void publishLocation({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
      });
    };

    const readBrowserLocation = () => {
      if (!active || acquiring || publishing) return;
      if (!navigator.geolocation) {
        setError("This browser does not support location sharing. Open AnySkill in a browser with geolocation enabled.");
        return;
      }
      acquiring = true;
      navigator.geolocation.getCurrentPosition(
        (position) => {
          acquiring = false;
          if (active) publishBrowserPosition(position);
        },
        (error) => {
          acquiring = false;
          if (!active) return;
          const message = error.code === error.PERMISSION_DENIED
            ? "Allow location access for AnySkill in your browser to share your Service Provider location."
            : error.code === error.POSITION_UNAVAILABLE
              ? "Your browser cannot determine your location yet. Check device location services and try again."
              : "The browser location request timed out. AnySkill will retry automatically.";
          setError(message);
        },
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
      );
    };

    const startBrowserLocationSharing = () => {
      if (!window.isSecureContext && window.location.hostname !== "localhost") {
        setError("Browser location sharing requires HTTPS. Open AnySkill using its secure HTTPS address.");
        return;
      }
      if (!navigator.geolocation) {
        setError("This browser does not support location sharing. Open AnySkill in a browser with geolocation enabled.");
        return;
      }

      // Install the browser watcher before requesting the first fix. The
      // heartbeat also refreshes stationary Service Providers and retries failed posts.
      browserWatchId = navigator.geolocation.watchPosition(
        publishBrowserPosition,
        (error) => {
          if (!active) return;
          const message = error.code === error.PERMISSION_DENIED
            ? "Allow location access for AnySkill in your browser to share your Service Provider location."
            : error.code === error.POSITION_UNAVAILABLE
              ? "Your browser cannot determine your location yet. Check device location services."
              : "The browser location request timed out. Retrying automatically.";
          setError(message);
        },
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
      );

      heartbeat = setInterval(readBrowserLocation, 15000);
      readBrowserLocation();
    };

    const startNativeLocationSharing = async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        throw new Error("Location permission is needed to show your live location on the Service Provider map.");
      }
      if (!active) return;

      // Start movement updates first. A failed initial GPS fix must not prevent
      // the watcher or periodic heartbeat from being installed.
      try {
        nativeSubscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 15000,
            // A stationary Service Provider must still receive periodic location fixes.
            distanceInterval: 0,
          },
          (position) => { void publishLocation(position.coords); },
        );
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "GPS movement tracking could not start. Retrying with periodic location checks.");
      }

      if (!active) return;

      // Bound each GPS acquisition so a stalled native location request cannot
      // permanently lock the heartbeat in the acquiring state.
      const acquireAndPublish = async () => {
        if (!active || acquiring || publishing) return;
        acquiring = true;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        try {
          console.info("[AnySkill location] Requesting a fresh foreground GPS fix");
          const position = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
            new Promise<never>((_, reject) => {
              timeoutId = setTimeout(
                () => reject(new Error("GPS did not return a fresh position within 12 seconds. Check device location services and GPS permissions.")),
                12000,
              );
            }),
          ]);
          if (active) {
            console.info("[AnySkill location] Foreground GPS fix received", {
              accuracyMetres: position.coords.accuracy,
            });
            await publishLocation(position.coords);
          }
        } catch (e) {
          console.error("[AnySkill location] Foreground GPS acquisition failed", e);
          if (active) setError(e instanceof Error ? e.message : "Could not obtain a current GPS location. Retrying automatically.");
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
          acquiring = false;
        }
      };

      // Publish once immediately, then retry every 15 seconds even when the
      // Service Provider is stationary. A timed-out request must not block later tries.
      await acquireAndPublish();
      if (!active) return;
      heartbeat = setInterval(() => { void acquireAndPublish(); }, 15000);
    };

    if (Platform.OS === "web") {
      startBrowserLocationSharing();
    } else {
      void startNativeLocationSharing().catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Could not start live location sharing.");
      });
    }

    return () => {
      active = false;
      if (heartbeat) clearInterval(heartbeat);
      if (browserWatchId != null && navigator.geolocation) {
        navigator.geolocation.clearWatch(browserWatchId);
      }
      nativeSubscription?.remove();
    };
  }, [p.mode, providerAvailable, providerHasEnRouteJob, providerHasConfirmedArrival]);

  const cancelLiveRequest = async () => {
    if (!matchingRequest || jobActionBusy) return;
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError("");
    try {
      await apiRequest(`/marketplace/requests/${matchingRequest.id}/cancel`, { method: "POST" }, true);
      setMatchingRequest(null);
      await loadMyRequests();
      setNotice("Your service request has been cancelled.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not cancel this request."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const scheduleLiveRequest = async () => {
    if (!matchingRequest || jobActionBusy) return;
    const scheduled = parseLocalDateTimeInput(scheduleDateTime);
    if (!scheduled || scheduled.getTime() < Date.now() + 15 * 60 * 1000) {
      setError("Choose a date and time at least 15 minutes from now."); return;
    }
    if (jobActionInProgressRef.current) return;
    jobActionInProgressRef.current = true;
    setJobActionBusy(true); setError("");
    try {
      const result = await apiRequest<{ preferredStartAt: string; scheduledAt: string; matching?: { notified?: number; wave?: number; exhausted?: boolean; scheduled?: boolean } }>(`/marketplace/requests/${matchingRequest.id}/schedule`, {
        method: "POST", body: JSON.stringify({ preferredStartAt: scheduled.toISOString() }),
      }, true);
      setMatchingRequest({
        ...matchingRequest,
        createdAt: new Date().toISOString(),
        preferredStartAt: result.preferredStartAt,
        scheduledAt: result.scheduledAt,
        notified: result.matching?.notified ?? 0,
        wave: result.matching?.wave ?? 1,
        exhausted: result.matching?.exhausted ?? false,
      });
      setSchedulePromptDismissed(false);
      await loadMyRequests();
      setNotice(result.matching?.notified
        ? `Your request is scheduled. All ${result.matching.notified} qualifying Service Providers were notified immediately.`
        : "Your request is scheduled. No qualifying Service Providers are available right now; AnySkill will notify them as they become available.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not schedule this request."); }
    finally { jobActionInProgressRef.current = false;
      setJobActionBusy(false); }
  };

  const hasActiveSeekerRequest = myRequests.some((request) =>
    request.status === "OPEN"
    || (request.jobEngagement && ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"].includes(request.jobEngagement.status)),
  );

  if (p.mode === "provider" && !providerJobsLoaded) {
    return <View style={[s.container, { flex: 1, justifyContent: "center", padding: 24 }]}>
      {error ? <><Text style={s.error}>{error}</Text><Primary label="Retry" onPress={() => { setError(""); void loadMyJobs(); }} /></> : <ContentLoader variant="page" rows={4} />}
    </View>;
  }

  const completedProviderJobForRating = p.mode === "provider" && activeProviderJobId
    ? myJobs.find((job) => job.request.id === activeProviderJobId && job.status === "COMPLETED" && !job.seekerReview && !ratedSeekerRequestIdsRef.current.has(job.request.id) && !dismissedRatingRequestIdsRef.current.has(job.request.id))
    : undefined;

  if (!dismissedRatingsLoaded) {
    return <View style={[s.container, { flex: 1, justifyContent: "center" }]}><ContentLoader variant="page" rows={3} /></View>;
  }

  if (p.mode === "seeker" && completedRequestAwaitingRating && journeyScreen && ratingDraft?.requestId === journeyScreen.requestId) {
    return <RatingScreen
      role="provider"
      personName={journeyScreen.providerName}
      serviceTitle={journeyScreen.title}
      rating={ratingDraft.skillRating}
      comment={ratingDraft.comment}
      busy={jobActionBusy}
      error={error}
      notice={notice}
      onDismiss={() => { dismissRatingOpportunity(journeyScreen.requestId); setRatingDraft(null); setJourneyScreen(null); setNotice(""); setError(""); p.onBack(); }}
      onRatingChange={(value) => setRatingDraft((current) => current ? { ...current, skillRating: value, platformRating: value } : current)}
      onCommentChange={(value) => setRatingDraft((current) => current ? { ...current, comment: value } : current)}
      onSubmit={() => void submitProviderRating(journeyScreen.requestId)}
    />;
  }

  if (completedProviderJobForRating && seekerRatingDraft?.requestId === completedProviderJobForRating.request.id) {
    return <RatingScreen
      role="seeker"
      personName={completedProviderJobForRating.seeker ? [completedProviderJobForRating.seeker.firstName, completedProviderJobForRating.seeker.lastName].filter(Boolean).join(" ") : "Customer"}
      serviceTitle={completedProviderJobForRating.request.title}
      rating={seekerRatingDraft.rating}
      comment={seekerRatingDraft.comment}
      busy={jobActionBusy}
      error={error}
      notice={notice}
      onDismiss={() => { dismissRatingOpportunity(completedProviderJobForRating.request.id); setSeekerRatingDraft(null); setActiveProviderJobId(null); setNotice(""); setError(""); p.onBack(); }}
      onRatingChange={(value) => setSeekerRatingDraft((current) => current ? { ...current, rating: value } : current)}
      onCommentChange={(value) => setSeekerRatingDraft((current) => current ? { ...current, comment: value } : current)}
      onSubmit={() => void submitSeekerRating(completedProviderJobForRating.request.id)}
    />;
  }

  return <View style={s.container}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}>
    <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}>
      {p.mode === "seeker" ? !seekerRequestsLoaded ? <View style={{ paddingVertical: 28 }}>
        {error ? <><Text style={s.error}>{error}</Text><Secondary label="Retry" onPress={() => void loadMyRequests()} /></> : <ContentLoader variant="section" rows={4} />}
      </View> : matchingRequest || journeyScreen || hasActiveSeekerRequest ? <View style={{ paddingVertical: 28 }}>
        <ContentLoader variant="section" rows={3} />
        <Text style={s.section}>Restoring your active service</Text>
        <Text style={s.helper}>{matchingRequest ? "Your existing request is being matched. The Matching screen is open." : "Your existing service is being restored. You cannot submit another request while it is active."}</Text>
      </View> : <>
        {!reviewingRequest ? <>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
          <Text style={requestForm.title}>Create service request</Text>
          <Text style={requestForm.step}>STEP 1 OF 2</Text>
        </View>
        <Text style={requestForm.helper}>Tell us what you need and where the work should happen.</Text>
        {!p.verified && <View style={s.notice}><Text style={s.noticeTitle}>Verification required to publish</Text><Text style={s.noticeText}>You can prepare your request now. Identity verification is required before it can be published.</Text></View>}

        <Text style={requestForm.label}>Which service do you need?</Text>
        <View style={requestForm.servicePicker}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={category ? "Change service, currently " + displaySkillName(category) : "Choose a service"}
            onPress={() => { setSkillQuery(""); setSkillSuggestions([]); setSkillSearchError(""); setSkillDropdownOpen(true); void searchSkills(""); }}
            style={{ flex: 1, minHeight: 52, flexDirection: "row", alignItems: "center" }}
          >
            <Text numberOfLines={1} style={{ flex: 1, color: category ? C.ink : "#8A9696", fontSize: 15 }}>{category ? displaySkillName(category) : "Tap to search for a service"}</Text>
            <RequestSearchIcon color={C.primary} />
          </Pressable>
          {category ? <Pressable
            accessibilityRole="button"
            accessibilityLabel="Remove selected service"
            onPress={() => { setCategory(""); setSkillQuery(""); setSkillSuggestions([]); }}
            hitSlop={10}
            style={{ paddingHorizontal: 10, paddingVertical: 8 }}
          >
            <Text style={{ color: "#B54747", fontSize: 13, fontWeight: "800" }}>Remove</Text>
          </Pressable> : null}
        </View>
        <Text style={requestForm.helper}>Search by service name. Choose from the matching results.</Text>
        <Modal visible={skillDropdownOpen} transparent animationType="slide" onRequestClose={() => setSkillDropdownOpen(false)}>
          <KeyboardAvoidingView
            style={{ flex: 1, justifyContent: "flex-end" }}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            keyboardVerticalOffset={0}
          >
            <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(10,25,18,0.42)" }}>
              <Pressable accessibilityLabel="Close service search" onPress={() => setSkillDropdownOpen(false)} style={{ flex: 1 }} />
              <View style={{ backgroundColor: "#FFFFFF", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 14, paddingBottom: Math.max(insets.bottom, 12), maxHeight: "88%", flexShrink: 1 }}>
              <View style={{ alignSelf: "center", width: 42, height: 5, borderRadius: 3, backgroundColor: "#D6E0D9", marginBottom: 16 }} />
              <Text style={{ color: C.ink, fontSize: 20, fontWeight: "900" }}>Find a service</Text>
              <Text style={{ color: C.muted, fontSize: 12, marginTop: 5, marginBottom: 12 }}>Start typing to search the service catalogue.</Text>
              <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1.5, borderColor: skillQuery ? C.primary : "#DCE5DF", borderRadius: 14, minHeight: 54, paddingLeft: 14, paddingRight: 8, backgroundColor: "#F9FBF9" }}>
                <RequestSearchIcon color={C.muted} />
                <TextInput
                  autoFocus
                  value={skillQuery}
                  onChangeText={(value) => { skillSearchRequestRef.current += 1; setSkillQuery(value); setCategory(""); setSkillSearchError(""); setSkillSuggestions([]); setSkillHasMore(false); setSkillBusy(value.trim().length >= 2); setSkillLoadingMore(false); }}
                  maxLength={100}
                  placeholder="Search plumbing, cleaning..."
                  placeholderTextColor="#8A9690"
                  returnKeyType="search"
                  autoCorrect={false}
                  style={{ flex: 1, minHeight: 50, paddingVertical: 0, color: C.ink, fontSize: 15 }}
                  accessibilityLabel="Search the service catalogue"
                />
                {skillQuery.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel="Clear service search" hitSlop={10} onPress={() => { skillSearchRequestRef.current += 1; setSkillQuery(""); setSkillSearchError(""); setSkillSuggestions([]); setSkillHasMore(false); setSkillBusy(false); setSkillLoadingMore(false); }} style={{ width: 36, height: 40, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: C.muted, fontSize: 20, fontWeight: "600" }}>×</Text>
                </Pressable> : null}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 18, marginBottom: 5 }}>
                <Text style={{ color: C.ink, fontSize: 13, fontWeight: "800" }}>{skillQuery.trim().length >= 2 ? "Matching services" : "Popular services"}</Text>
                <Text style={{ color: C.muted, fontSize: 11 }}>{skillQuery.trim().length >= 2 ? "Select one" : "Explore"}</Text>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} style={{ marginTop: 2, flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 12 }} showsVerticalScrollIndicator={false}>
                {skillBusy ? <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 24, gap: 9 }}>
                  <ActivityIndicator size="small" color={C.primary} />
                  <Text style={{ color: C.muted, fontSize: 13 }}>Finding matching services...</Text>
                </View> : null}
                {!skillBusy && skillSearchError ? <View style={{ alignItems: "center", paddingVertical: 22, paddingHorizontal: 12 }}>
                  <Text style={{ color: C.ink, fontSize: 14, fontWeight: "700", textAlign: "center" }}>Services couldn't load</Text>
                  <Text style={{ color: C.muted, fontSize: 12, textAlign: "center", marginTop: 5 }}>{skillSearchError}</Text>
                  <Pressable accessibilityRole="button" onPress={() => void searchSkills(skillQuery)} style={{ marginTop: 12, paddingHorizontal: 18, paddingVertical: 10, backgroundColor: "#E9F7EF", borderRadius: 10 }}>
                    <Text style={{ color: C.primary, fontWeight: "800", fontSize: 13 }}>Try again</Text>
                  </Pressable>
                </View> : null}
                {!skillBusy && !skillSearchError && skillSuggestions.length === 0 ? <View style={{ alignItems: "center", paddingVertical: 24, paddingHorizontal: 12 }}>
                  <Text style={{ color: C.ink, fontSize: 14, fontWeight: "700", textAlign: "center" }}>{skillQuery.trim().length < 2 ? "Find the right service" : "No exact matches yet"}</Text>
                  <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, textAlign: "center", marginTop: 5 }}>{skillQuery.trim().length < 2 ? "Browse popular categories or type at least 2 letters to search." : "Try a different word, or add this as a custom service below."}</Text>
                </View> : null}
                {skillSuggestions.map((skill) => <Pressable
                  key={skill.name}
                  accessibilityRole="button"
                  accessibilityLabel={"Select service " + displaySkillName(skill.name)}
                  onPress={() => { setCategory(skill.name); setSkillQuery(displaySkillName(skill.name)); setSkillDropdownOpen(false); }}
                  style={{ minHeight: 54, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: "#EEF2EF", backgroundColor: category === skill.name ? "#F0F7F2" : "#FFFFFF" }}
                >
                  <View style={{ flex: 1, justifyContent: "center" }}>
                    <Text style={{ color: C.ink, fontSize: 14, fontWeight: "700" }}>{displaySkillName(skill.name)}</Text>
                  </View>
                  {category === skill.name ? <Text style={{ color: C.primary, fontSize: 17, fontWeight: "900" }}>✓</Text> : <Text style={{ color: "#A3AEA7", fontSize: 18 }}>›</Text>}
                </Pressable>)}
                {skillHasMore ? <Pressable disabled={skillLoadingMore} onPress={() => void searchSkills(skillQuery, skillSuggestions.length, true)} style={{ padding: 14, alignItems: "center" }}>
                  <Text style={{ color: C.primary, fontWeight: "800" }}>{skillLoadingMore ? "Loading..." : "Load more services"}</Text>
                </Pressable> : null}
                {skillQuery.trim().length >= 2 && !skillSuggestions.some((skill) => skill.name.toLowerCase() === skillQuery.trim().toLowerCase()) ?
                  <Pressable accessibilityRole="button" accessibilityLabel={"Use custom service " + skillQuery.trim()} onPress={() => { setSkillDropdownOpen(false); void addSkill(); }} disabled={skillBusy} style={{ paddingHorizontal: 14, paddingVertical: 12, backgroundColor: "#F3F8F4", marginTop: 8 }}>
                    <Text style={s.addSkillText}>{skillBusy ? "Checking service..." : `＋ Use “${skillQuery.trim()}”`}</Text>
                  </Pressable> : null}
              </ScrollView>
              <Pressable onPress={() => setSkillDropdownOpen(false)} style={{ minHeight: 46, justifyContent: "center", alignItems: "center", borderTopWidth: 1, borderTopColor: "#EEF2EF" }}>
                <Text style={{ color: C.primary, fontWeight: "800" }}>Close</Text>
              </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        <Text style={requestForm.label}>{isDrivingRequest ? "Driver special note (optional)" : "Describe the work"}</Text>
        <TextInput accessibilityLabel={isDrivingRequest ? "Driver special note" : "Describe the work"} value={description} onChangeText={setDescription} maxLength={5000} placeholder={isDrivingRequest ? "Add any important instructions for the Driver (optional)" : "e.g. Repair a leaking kitchen tap"} multiline style={[requestForm.input, requestForm.multiline]} />

        <Text style={requestForm.label}>Related images (optional)</Text>
        <Text style={requestForm.helper}>Add up to 5 photos to help Service Providers understand the work. JPEG, PNG or WebP · max 10 MB each.</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 9, marginTop: 8 }}>
          {requestImageAssets.map((asset) => <View key={asset.id} style={{ width: 76 }}>
            <Image source={{ uri: asset.uri }} style={requestForm.thumbnail} />
            <Pressable accessibilityRole="button" accessibilityLabel={"Remove request image " + asset.name} hitSlop={8} onPress={() => setRequestImageAssets((items) => items.filter((item) => item.id !== asset.id))} style={requestForm.thumbnailRemove}>
              <Text style={{ color: "#FFFFFF", fontWeight: "900" }}>×</Text>
            </Pressable>
            <Text numberOfLines={1} style={{ color: "#59645E", fontSize: 9, marginTop: 4 }}>{asset.name}</Text>
          </View>)}
        </View>
        {requestImageAssets.length < 5 ? <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Upload photos from gallery" disabled={uploadingRequestImages || busy} onPress={() => void pickRequestImages("library")} android_ripple={{ color: "#E8F2EC" }} style={[requestForm.photoAction, { opacity: uploadingRequestImages || busy ? 0.55 : 1 }]}>
            <RequestImageIcon kind="gallery" color="#207E52" />
            <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "800" }}>Upload photos</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Take a photo with camera" disabled={uploadingRequestImages || busy} onPress={() => void pickRequestImages("camera")} android_ripple={{ color: "#D9EAE0" }} style={[requestForm.photoAction, requestForm.photoActionPrimary, { opacity: uploadingRequestImages || busy ? 0.55 : 1 }]}>
            <RequestImageIcon kind="camera" color="#207E52" />
            <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "800" }}>Take photo</Text>
          </Pressable>
        </View> : <Text style={s.helper}>Maximum of 5 images added.</Text>}
        {uploadingRequestImages ? <Text style={[s.helper, { marginTop: 8 }]}>Uploading your photos securely…</Text> : null}

        {isDrivingRequest ? <>
          <Text style={requestForm.label}>What type of Driving service do you need?</Text>
          <View style={s.choiceRow}>
            {([{ value: "PASSENGER_E_HAILING", label: "Passenger" }, { value: "DELIVERY", label: "Delivery" }, { value: "OTHER", label: "Other" }] as const).map((item) => <Pressable key={item.value} accessibilityRole="radio" accessibilityState={{ selected: drivingServiceType === item.value }} onPress={() => setDrivingServiceType(item.value)} style={[requestForm.choice, drivingServiceType === item.value && requestForm.choiceActive]}><Text style={[requestForm.choiceText, drivingServiceType === item.value && requestForm.choiceTextActive]}>{item.label}</Text></Pressable>)}
          </View>
        </> : null}
        {isDrivingRequest ? <View style={{ marginTop: 12, backgroundColor: "#E8EDE9", padding: 10 }}>
          {pickupCoordinates ? <MapPinPicker latitude={pickupCoordinates.latitude} longitude={pickupCoordinates.longitude} selectedLatitude={pickupCoordinates.latitude} selectedLongitude={pickupCoordinates.longitude} onSelect={() => undefined} readOnly showCoordinates={false} /> : requestLatitude != null && requestLongitude != null ? <MapPinPicker latitude={requestLatitude} longitude={requestLongitude} selectedLatitude={null} selectedLongitude={null} onSelect={() => undefined} readOnly showCoordinates={false} showCenterMarker /> : <View style={{ height: 180, alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#53665B", fontWeight: "800" }}>Loading Google Maps pickup view…</Text></View>}
          <Text style={requestForm.label}>Pickup address</Text>
          <TextInput accessibilityLabel="Pickup address search" value={pickupSearch} onChangeText={(value) => { setPickupSearch(value); setPickupCoordinates(null); setPickupAddress(""); }} placeholder={locationBusy && !pickupCoordinates ? "Getting your current location..." : "Search for a pickup address"} style={s.input}/>
          <Secondary label={locationBusy ? "Getting current location..." : "Use my current location"} onPress={() => void useCurrentPickupLocation()} disabled={locationBusy} />
          {pickupSuggestions.length ? <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 10, marginTop: 4, overflow: "hidden" }}>
            {pickupSuggestions.map((item) => <Pressable key={item.placeId} accessibilityRole="button" accessibilityLabel={"Select pickup address " + item.label} onPress={() => void selectTripAddress(item.placeId, "pickup")} style={{ padding: 12, borderBottomWidth: 1, borderBottomColor: "#EEF2EF" }}><Text style={s.body}>{item.label}</Text></Pressable>)}
          </View> : null}
          {pickupAddress ? <Text style={s.selectedSkill}>✓ {pickupAddress}</Text> : null}
          <Text style={[requestForm.label, { marginTop: 20 }]}>Destination address</Text>
          <Text style={s.helper}>Where is the trip ending?</Text>
          <TextInput accessibilityLabel="Destination address search" value={destinationSearch} onChangeText={(value) => { setDestinationSearch(value); setDestinationCoordinates(null); setDestinationAddress(""); }} placeholder="Start typing the destination address" style={s.input}/>
          {destinationSuggestions.length ? <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 10, marginTop: 4, overflow: "hidden" }}>
            {destinationSuggestions.map((item) => <Pressable key={item.placeId} accessibilityRole="button" accessibilityLabel={"Select destination address " + item.label} onPress={() => void selectTripAddress(item.placeId, "destination")} style={{ padding: 12, borderBottomWidth: 1, borderBottomColor: "#EEF2EF" }}><Text style={s.body}>{item.label}</Text></Pressable>)}
          </View> : null}
          {destinationAddress ? <Text style={s.selectedSkill}>✓ {destinationAddress}</Text> : null}
          <Text style={s.helper}>Google Maps calculates the driving distance between these selected addresses.</Text>
        </View> : <>
          <View style={[requestForm.divider, { marginTop: 12 }]}>
            <Text style={s.offerTitle}>Service location</Text>
            <Text style={s.helper}>Your detected location appears here. Edit it or search for another address, suburb or area.</Text>
            <View style={[requestForm.locationWrap, requestLatitude != null && requestForm.locationWrapSelected]}>
              <TextInput accessibilityLabel="Service location address" value={addressSearch} onFocus={() => setEditingLocation(true)} onChangeText={(value) => {
                jobLocationResolutionRef.current += 1;
                setAddressSearch(value);
                setLocation(value);
                setRequestLatitude(null);
                setRequestLongitude(null);
                setJobLocationSuggestions([]);
                setEditingLocation(true);
                setNotice("");
              }} maxLength={300} selection={!editingLocation ? { start: 0, end: 0 } : undefined} placeholder={locationBusy ? "Getting your current location…" : "Enter an address, suburb or area"} returnKeyType="search" style={[requestForm.input, { flex: 1, borderWidth: 0, paddingHorizontal: 0, minHeight: 50 }]} />
              {addressSearch.length ? <Pressable accessibilityRole="button" accessibilityLabel="Clear service location" hitSlop={10} onPress={() => {
                jobLocationResolutionRef.current += 1;
                setAddressSearch(""); setLocation(""); setRequestLatitude(null); setRequestLongitude(null); setJobLocationSuggestions([]); setEditingLocation(true);
              }} style={{ paddingHorizontal: 8, minHeight: 44, justifyContent: "center" }}><Text style={{ color: "#53645A", fontSize: 20, fontWeight: "700" }}>×</Text></Pressable> : null}
            </View>
            {editingLocation && !addressSearch.trim() ? <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 10, overflow: "hidden" }}>
              <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 0.8, paddingHorizontal: 12, paddingTop: 11, paddingBottom: 4 }}>QUICK PICKS</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Use current location" disabled={locationBusy} onPress={() => void useCurrentJobLocation()} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: "#EEF2EF" }}>
                <RequestLocationIcon color="#207E52" />
                <Text style={{ color: "#1D3026", fontSize: 13, fontWeight: "700", flex: 1 }}>{locationBusy ? "Getting current location…" : "Use current location"}</Text>
                <Text style={{ color: "#8A9690", fontSize: 18 }}>›</Text>
              </Pressable>
              {savedHomeLocation?.homeLatitude != null && savedHomeLocation?.homeLongitude != null ? <Pressable accessibilityRole="button" accessibilityLabel="Use saved Home Location" disabled={locationBusy} onPress={() => void useSavedHomeLocation()} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: 12 }}>
                <RequestHomeIcon color="#207E52" />
                <Text style={{ color: "#1D3026", fontSize: 13, fontWeight: "700", flex: 1 }}>Home location</Text>
                <Text numberOfLines={1} style={{ color: "#8A9690", fontSize: 11, maxWidth: "45%" }}>{savedHomeLocation.homeLocationLabel || "Saved address"}</Text>
              </Pressable> : null}
            </View> : null}
            {editingLocation && addressSearch.trim().length >= 3 && jobLocationSuggestions.length ? <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 10, overflow: "hidden" }}>
              {jobLocationSuggestions.map((item) => <Pressable key={item.placeId} accessibilityRole="button" accessibilityLabel={"Select service location " + item.label} onPress={() => void selectJobPlace(item.placeId)} style={{ paddingHorizontal: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#EEF2EF" }}>
                <Text style={{ color: "#1D3026", fontSize: 13, fontWeight: "700" }}>{item.label}</Text>
              </Pressable>)}
            </View> : null}
            {editingLocation && addressSearch.trim().length >= 3 && !jobLocationSuggestions.length && !locationBusy ? <Text style={s.helper}>Keep typing or try a more specific address or suburb.</Text> : null}
            {requestLatitude != null && requestLongitude != null ? <Text style={{ color: "#207E52", fontSize: 11, fontWeight: "800" }}>✓ Location selected</Text> : <Text style={{ color: "#A15C18", fontSize: 11, fontWeight: "700" }}>Choose a suggestion to confirm the location.</Text>}
          </View>
        </>}
        {deliveryMode !== "REMOTE" ? <>
          <Text style={requestForm.label}>Service Provider search radius</Text>
          <Text style={requestForm.helper}>Choose how far away Service Providers may be from the service location.</Text>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            {[5, 10, 20, 50].map((radius) => <Pressable key={radius} accessibilityRole="radio" accessibilityState={{ selected: searchRadiusKm === radius }} android_ripple={{ color: "#DDEBE2" }} onPress={() => setSearchRadiusKm(radius)} style={[requestForm.radius, searchRadiusKm === radius && requestForm.radiusActive]}>
              <Text style={{ color: searchRadiusKm === radius ? "#207E52" : "#53645A", fontSize: 12, fontWeight: "900" }}>{radius} km</Text>
            </Pressable>)}
          </View>
        </> : null}

        {!isDrivingRequest ? <>
        <Text style={requestForm.label}>How should the service happen?</Text>
        <View style={s.choiceRow}>
          {(["ONSITE", "REMOTE", "EITHER"] as const).map((value) => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: deliveryMode === value }} android_ripple={{ color: "#DDEBE2" }} onPress={() => setDeliveryMode(value)} style={[requestForm.choice, deliveryMode === value && requestForm.choiceActive]}><Text style={[requestForm.choiceText, deliveryMode === value && requestForm.choiceTextActive]}>{value === "ONSITE" ? "On-site" : value === "REMOTE" ? "Remote" : "Either"}</Text></Pressable>)}
        </View>
        </> : <Text style={s.helper}>Driving trips are on-site and priced using the selected route distance.</Text>}
        <View style={requestForm.reassurance}>
          <Text style={requestForm.reassuranceTitle}>You're in control</Text>
          <Text style={requestForm.reassuranceBody}>Review your request before it is published. Skilled people are only notified after you confirm.</Text>
        </View>
        <Primary label={uploadingRequestImages ? "Uploading images..." : "Continue to review"} onPress={continueToReview} disabled={busy || locationBusy || uploadingRequestImages} />
        {verificationPrompt && <View style={s.notice}><Text style={s.noticeTitle}>Verify before publishing</Text><Text style={s.noticeText}>Your request details are saved on this screen. Complete identity verification before publishing.</Text><Secondary label="Go to identity verification" onPress={p.onStartVerification} /></View>}
                </> : <>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
          <Text style={requestForm.title}>Review your request</Text>
          <Text style={requestForm.step}>STEP 2 OF 2</Text>
        </View>
        <Text style={requestForm.helper}>Almost there! Check that everything is correct before publishing your service request.</Text>
        <View style={requestForm.reviewSection}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={s.offerTitle}>Service</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Edit request details" hitSlop={8} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 8 }} onPress={() => setReviewingRequest(false)}><Text style={{ color: "#207E52", fontSize: 12, fontWeight: "900" }}>Edit</Text></Pressable>
          </View>
          <Text style={s.body}>{displaySkillName(category)}</Text>
          {description.trim() ? <Text style={s.helper}>{isDrivingRequest ? `Driver special note: ${description.trim()}` : description.trim()}</Text> : isDrivingRequest ? <Text style={s.helper}>No special note added.</Text> : null}
          {requestImageAssets.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>{requestImageAssets.map((asset) => <Image key={asset.id} source={{ uri: asset.uri }} style={{ width: 64, height: 64, borderRadius: 9 }} />)}</View> : null}
        </View>
        <View style={requestForm.reviewSection}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={s.offerTitle}>Job location</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Edit request details" hitSlop={8} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 8 }} onPress={() => setReviewingRequest(false)}><Text style={{ color: "#207E52", fontSize: 12, fontWeight: "900" }}>Edit</Text></Pressable>
          </View>
          {isDrivingRequest ? <><Text style={s.body}>Pickup: {pickupAddress || "Not selected"}</Text><Text style={s.body}>Destination: {destinationAddress || "Not selected"}</Text></> : <Text style={s.body}>{deliveryMode === "REMOTE" ? "No physical location required" : location || "Location unavailable"}</Text>}

        </View>
        <View style={requestForm.reviewSection}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={s.offerTitle}>Service arrangement</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Edit request details" hitSlop={8} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 8 }} onPress={() => setReviewingRequest(false)}><Text style={{ color: "#207E52", fontSize: 12, fontWeight: "900" }}>Edit</Text></Pressable>
          </View>
          <Text style={s.body}>{isDrivingRequest ? "Driving trip" : deliveryMode === "ONSITE" ? "On-site" : deliveryMode === "REMOTE" ? "Remote" : "Either"}</Text>
          {isDrivingRequest ? <Text style={s.helper}>Driving service: {drivingServiceType === "PASSENGER_E_HAILING" ? "Passenger / e-hailing" : drivingServiceType === "DELIVERY" ? "Delivery" : drivingServiceType === "OTHER" ? "Other" : "Not selected"}</Text> : null}
          {deliveryMode !== "REMOTE" ? <Text style={s.helper}>Service Provider search radius: {searchRadiusKm} km</Text> : null}
        </View>
        <View style={{ backgroundColor: "#E9F7EF", borderRadius: 14, padding: 14, marginTop: 14 }}>
          <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "900" }}>You're in control</Text>
          <Text style={{ color: "#52665B", fontSize: 11, lineHeight: 17, marginTop: 5 }}>Nothing has been published or sent to skilled people yet. You decide when to publish.</Text>
        </View>
        {!p.verified && <View style={s.notice}><Text style={s.noticeTitle}>Verification required to publish</Text><Text style={s.noticeText}>Identity verification is required before your request can be published.</Text><Secondary label="Go to identity verification" onPress={p.onStartVerification} /></View>}
        <Primary label={busy ? "Publishing..." : "Publish service request"} onPress={submitRequest} disabled={busy || uploadingRequestImages} />
        <Secondary label="Back to edit request" onPress={() => setReviewingRequest(false)} />
        </>}
        </> : <>
      </>}
      {notice ? <Text style={s.success}>{notice}</Text> : null}
      {error ? <Text style={s.error}>{error}</Text> : null}
    </ScrollView>
    </KeyboardAvoidingView>
    <Modal visible={p.mode === "seeker" && matchingRequest !== null} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => undefined}>
      <View style={{ flex: 1, backgroundColor: "#F6F8FA", paddingHorizontal: 10, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }}>
        {p.platformHeader}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center" }}>
          <Text style={{ color: "#1B5E20", fontSize: 11, fontWeight: "900" }}>{matchingRequest?.scheduledAt ? "REQUEST SCHEDULED" : "REQUEST SUBMITTED"}</Text>
        </View>
        {matchingRequest ? (() => {
          const elapsedMs = Math.max(0, clockNow - Date.parse(matchingRequest.createdAt));
          const activeOfferRequest = myRequests.find((item) => item.id === matchingRequest.id);
          const isScheduled = Boolean(activeOfferRequest?.scheduledAt ?? matchingRequest.scheduledAt);
          const scheduledStartAt = activeOfferRequest?.preferredStartAt ?? matchingRequest.preferredStartAt;
          const noProviderMatched = matchingRequest.notified === 0;
          const timedOut = !isScheduled && noProviderMatched && elapsedMs >= 5 * 60 * 1000;
          const showSchedulePrompt = timedOut && !schedulePromptDismissed;
          const remainingMs = Math.max(0, 5 * 60 * 1000 - elapsedMs);
          const offers = activeOfferRequest?.providerResponses.filter((offer) => offer.status === "OFFERED" && !dismissedOfferIds.includes(offer.id)) ?? [];
          const currentOffer = (activeOfferId ? offers.find((offer) => offer.id === activeOfferId) : null) ?? offers[0] ?? null;
          const activeOffer = currentOffer?.id === activeOfferId ? currentOffer : null;
          const isDrivingOffer = matchingRequest.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving";
          const tripDistanceKm = Number(activeOfferRequest?.tripDistanceKm ?? 0);
          const perKilometreRate = Number(activeOffer?.perKilometreRateAtOffer ?? 0);
          const tripFare = tripDistanceKm > 0 && perKilometreRate > 0 ? Number((tripDistanceKm * perKilometreRate).toFixed(2)) : null;
          const profile = activeOffer?.provider?.providerProfile;
          const rating = profile?.ratings;
          return activeOffer ? (
            <View style={{ flex: 1, justifyContent: "flex-end" }}>
              <Pressable onPress={() => { setActiveOfferId(null); setShowProviderProfile(false); }} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(10, 24, 18, 0.38)", zIndex: 0 }} />
              <View style={{ maxHeight: "90%", backgroundColor: "#F6F8F6", borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingTop: 10, paddingHorizontal: 12, paddingBottom: 18, borderWidth: 1, borderColor: "#DDE5DF", zIndex: 1, elevation: 20 }}>
                <View style={{ width: 42, height: 5, borderRadius: 3, backgroundColor: "#C8D3CC", alignSelf: "center", marginBottom: 8 }} />
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: "#207E52", fontSize: 11, fontWeight: "900", letterSpacing: 1 }}>NEW SERVICE PROVIDER OFFER</Text>
                  <Pressable onPress={() => { setActiveOfferId(null); setShowProviderProfile(false); }}><Text style={{ color: "#53645A", fontWeight: "900", padding: 8 }}>Close</Text></Pressable>
                </View>
                <ScrollView style={{ marginTop: 4 }} contentContainerStyle={{ paddingBottom: 24 }}>
              <Pressable onPress={() => { setActiveOfferId(null); setShowProviderProfile(false); }} style={{ paddingVertical: 10 }}><Text style={{ color: "#207E52", fontWeight: "800" }}>‹ Back to matching</Text></Pressable>
              {showProviderProfile ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 22, padding: 20, marginTop: 16 }}>
                <Text style={{ color: "#191F1C", fontSize: 25, fontWeight: "900" }}>Service Provider profile</Text>
                <Text style={{ color: "#191F1C", fontSize: 21, fontWeight: "900", marginTop: 14 }}>{profile?.publicName || "Service Provider"}</Text>
                <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "800", marginTop: 6 }}>✓ Identity verified</Text>
                <Text style={{ color: "#191F1C", marginTop: 12 }}>★ {rating?.overallIsRated ? rating.overall.toFixed(1) : "New"} · {rating?.overallReviewCount ?? 0} reviews</Text>
                <Text style={{ color: "#59645E", marginTop: 15 }}>Skills: {profile?.skillCategories?.join(", ") || "Not provided"}</Text>
                <Text style={{ color: "#59645E", marginTop: 8 }}>Service areas: {profile?.serviceAreas?.join(", ") || "Not provided"}</Text>
                <Text style={{ color: "#59645E", marginTop: 8 }}>Delivery: {profile?.deliveryModes?.join(", ") || "Not provided"}</Text>
                <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 18, marginTop: 18 }}>Identity verification confirms identity only. It does not certify qualifications, experience or work quality.</Text>
              </View> : <>
                <Text style={{ color: "#207E52", fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginTop: 8 }}>NEW SERVICE PROVIDER OFFER</Text>
                <Text style={{ color: "#191F1C", fontSize: 28, fontWeight: "900", marginTop: 8 }}>Review this offer</Text>
                <View style={{ backgroundColor: "#FFFFFF", borderRadius: 22, borderWidth: 1, borderColor: "#DDE5DF", padding: 19, marginTop: 18 }}>
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: "#DDEFE8", alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#207E52", fontSize: 21, fontWeight: "900" }}>{(profile?.publicName || "SP").split(/\s+/).map((part) => part[0]).slice(0,2).join("").toUpperCase()}</Text></View>
                    <View style={{ flex: 1, marginLeft: 13 }}><Text style={{ color: "#191F1C", fontSize: 19, fontWeight: "900" }}>{profile?.publicName || "Service Provider"}</Text><Text style={{ color: "#207E52", fontSize: 11, fontWeight: "900", marginTop: 5 }}>✓ Identity verified</Text></View>
                  </View>
                  <Text style={{ color: "#191F1C", fontWeight: "800", marginTop: 16 }}>★ {rating?.overallIsRated ? rating.overall.toFixed(1) : "New Service Provider"} · {rating?.overallReviewCount ?? 0} reviews</Text>
                  <View style={{ backgroundColor: "#F4F7F5", borderRadius: 14, padding: 14, marginTop: 15 }}><Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900" }}>SERVICE PROVIDER MESSAGE</Text><Text style={{ color: "#24352D", fontSize: 14, lineHeight: 21, marginTop: 8 }}>{activeOffer.message || "I am available to assist with your request."}</Text></View>
                  {isDrivingOffer ? <View style={{ backgroundColor: "#F4F7F5", borderRadius: 13, padding: 13, marginTop: 12 }}>
                    <Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900" }}>PICKUP</Text>
                    <Text style={{ color: "#24352D", fontSize: 12, fontWeight: "800", marginTop: 4 }}>{activeOfferRequest?.pickupLocation || "Pickup unavailable"}</Text>
                    <Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900", marginTop: 10 }}>DESTINATION</Text>
                    <Text style={{ color: "#24352D", fontSize: 12, fontWeight: "800", marginTop: 4 }}>{activeOfferRequest?.destinationLocation || activeOfferRequest?.location || "Destination unavailable"}</Text>
                  </View> : null}
                  <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 12 }}>
                    {[["SKILL", matchingRequest.skillCategory], ["EXPERIENCE", profile?.experience || "Not provided"], ["DISTANCE", profile?.distanceKm == null ? "Not available" : `${profile.distanceKm.toFixed(1)} km away`], ["AVAILABILITY", profile?.isAvailable ? "Available now" : "Currently unavailable"]].map(([label,value]) => <View key={label} style={{ width: "50%", paddingVertical: 10 }}><Text style={{ color: "#829087", fontSize: 9, fontWeight: "900" }}>{label}</Text><Text style={{ color: "#24352D", fontSize: 14, fontWeight: "800", marginTop: 5 }}>{value}</Text></View>)}
                  </View>
                  {isDrivingOffer ? <View style={{ backgroundColor: "#191F1C", borderRadius: 16, padding: 16, marginTop: 8 }}>
                    <Text style={{ color: "#C8D9D0", fontSize: 10, fontWeight: "900" }}>DRIVER'S RATE</Text>
                    <Text style={{ color: "#FFFFFF", fontSize: 25, fontWeight: "900", marginTop: 5 }}>R {perKilometreRate > 0 ? perKilometreRate.toFixed(2) : "—"}<Text style={{ color: "#D4E0D9", fontSize: 12 }}> / km</Text></Text>
                    <View style={{ height: 1, backgroundColor: "#486056", marginVertical: 12 }}/>
                    <Text style={{ color: "#C8D9D0", fontSize: 10, fontWeight: "900" }}>GOOGLE MAPS TRIP DISTANCE</Text>
                    <Text style={{ color: "#FFFFFF", fontSize: 18, fontWeight: "800", marginTop: 4 }}>{tripDistanceKm > 0 ? `${tripDistanceKm.toFixed(2)} km` : "Unavailable"}</Text>
                    <Text style={{ color: "#C8D9D0", fontSize: 10, fontWeight: "900", marginTop: 13 }}>CALCULATED TRIP FARE</Text>
                    <Text style={{ color: "#FFFFFF", fontSize: 28, fontWeight: "900", marginTop: 4 }}>{tripFare == null ? "Unavailable" : `R ${tripFare.toFixed(2)}`}</Text>
                  </View> : <>
                    <View style={{ backgroundColor: "#191F1C", borderRadius: 16, padding: 16, marginTop: 8 }}><Text style={{ color: "#C8D9D0", fontSize: 10, fontWeight: "900" }}>SERVICE PROVIDER'S HOURLY RATE</Text><Text style={{ color: "#FFFFFF", fontSize: 26, fontWeight: "900", marginTop: 5 }}>{activeOffer.hourlyRateAtOffer == null ? "To be confirmed" : `R ${Number(activeOffer.hourlyRateAtOffer).toFixed(2)}`}<Text style={{ color: "#D4E0D9", fontSize: 12 }}> / hr</Text></Text></View>
                    <View style={{ backgroundColor: "#EAF1EC", borderRadius: 14, padding: 14, marginTop: 9 }}>
                      <Text style={{ color: "#53645A", fontSize: 10, fontWeight: "900" }}>ASSESSMENT</Text>
                      <Text style={{ color: "#191F1C", fontSize: 16, fontWeight: "900", marginTop: 5 }}>Included · No call-out or assessment fee</Text>
                    </View>
                    <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 10 }}>The Service Provider will assess the work, confirm the scope and submit estimated hours and the final price for your approval before work begins.</Text>
                  </>}
                  <Pressable onPress={() => setShowProviderProfile(true)} style={{ paddingVertical: 16, alignItems: "center" }}><Text style={{ color: "#207E52", fontWeight: "900" }}>View full Service Provider profile →</Text></Pressable>
                  <Text style={{ color: "#829087", fontSize: 10, textAlign: "center" }}>Identity verification confirms identity only.</Text>
                </View>
                <Pressable onPress={() => void declineProviderOffer(matchingRequest.id, activeOffer.id)} disabled={!!selectingOfferId || jobActionBusy} style={{ borderWidth: 1, borderColor: "#D7E0DA", borderRadius: 15, padding: 15, alignItems: "center", marginTop: 15, backgroundColor: "#FFFFFF" }}><Text style={{ color: "#53645A", fontWeight: "900" }}>Decline offer</Text></Pressable>
                <Pressable onPress={() => void cancelLiveRequest()} disabled={!!selectingOfferId || jobActionBusy} style={{ borderWidth: 1, borderColor: "#E7B8B4", borderRadius: 15, padding: 14, alignItems: "center", marginTop: 10, backgroundColor: "#FFF8F7" }}>
                  <Text style={{ color: "#B42318", fontWeight: "900" }}>{jobActionBusy ? "Please wait..." : "Cancel entire service request"}</Text>
                  <Text style={{ color: "#8D4B46", fontSize: 11, marginTop: 4 }}>Closes the request and all pending offers</Text>
                </Pressable>
                <Pressable onPress={() => { console.log("[AnySkill] Accept offer tapped", { requestId: matchingRequest.id, responseId: activeOffer.id }); void selectProvider(matchingRequest.id, activeOffer.id); }} hitSlop={8} disabled={!!selectingOfferId || jobActionBusy} style={{ backgroundColor: "#207E52", borderRadius: 15, padding: 16, alignItems: "center", justifyContent: "center", marginTop: 10, minHeight: 54, zIndex: 2, elevation: 5 }}>{selectingOfferId === activeOffer.id ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900" }}>Accept offer</Text>}</Pressable>
                {error ? <Text style={{ color: "#B42318", fontSize: 13, lineHeight: 19, fontWeight: "700", marginTop: 12, textAlign: "center" }}>{error}</Text> : null}
                {notice ? <Text style={{ color: "#207E52", fontSize: 13, lineHeight: 19, fontWeight: "700", marginTop: 12, textAlign: "center" }}>{notice}</Text> : null}
              </>}
                </ScrollView>
              </View>
            </View>
          ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
            <View style={{ alignItems: "center", marginTop: 35 }}>
              {isScheduled ? <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "900" }}>SCHEDULED SERVICE</Text>
                : showSchedulePrompt ? <Text style={{ color: "#9A5B00", fontSize: 12, fontWeight: "900" }}>NO PROVIDER MATCHED</Text>
                : <ActivityIndicator size="large" color="#0066CC" />}
              <Text style={{ color: "#0B2545", fontSize: 26, lineHeight: 32, fontWeight: "900", textAlign: "center", marginTop: 20 }}>
                {isScheduled ? "Your request is scheduled." : showSchedulePrompt ? "No Service Provider has matched yet." : "Finding the best Service Provider for you."}
              </Text>
              <Text style={{ color: "#59645E", fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 10 }}>
                {isScheduled
                  ? scheduledStartAt && Date.parse(scheduledStartAt) <= clockNow
                    ? "The scheduled time has passed and no Service Provider accepted. Choose a new time and we will notify qualifying providers immediately."
                    : scheduledStartAt
                      ? `Scheduled for ${new Date(scheduledStartAt).toLocaleString("en-ZA", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. ${matchingRequest.notified > 0 ? `All ${matchingRequest.notified} qualifying Service Providers were notified immediately.` : "No qualifying Service Providers are available right now. We will notify them as they become available."}`
                      : "Your scheduled request has been sent to qualifying Service Providers."
                  : showSchedulePrompt
                    ? "Would you like to schedule this service instead? Your request details will be kept, and qualifying Service Providers will be notified as soon as you schedule it."
                    : "This screen stays open while AnySkill matches your request. You can cancel at any time."}
              </Text>
              {!isScheduled && !timedOut && noProviderMatched
                ? <Text style={{ color: "#0066CC", fontSize: 16, fontWeight: "900", marginTop: 12 }}>Time remaining: {Math.floor(remainingMs / 60000)}:{String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, "0")}</Text>
                : null}
            </View>
            <View style={{ backgroundColor: "#FFFFFF", borderRadius: 16, borderWidth: 1, borderColor: "#E1E8E3", padding: 16, marginTop: 25 }}>
              <Text style={{ color: "#59645E", fontSize: 11, fontWeight: "800" }}>YOUR REQUEST</Text>
              <Text style={{ color: "#0B2545", fontSize: 17, fontWeight: "900", marginTop: 7 }}>{matchingRequest.title}</Text>
              <Text style={{ color: "#0066CC", fontSize: 13, fontWeight: "800", marginTop: 5 }}>{displaySkillName(matchingRequest.skillCategory)}</Text>
              {matchingRequest.location ? <Text style={{ color: "#59645E", fontSize: 12, marginTop: 7 }}>📍 {matchingRequest.location}</Text> : null}
              <Text style={{ color: "#59645E", fontSize: 12, marginTop: 8 }}>{isScheduled ? "Scheduled request · All qualifying Service Providers are notified immediately" : `Matching attempt ${matchingRequest.wave} · AnySkill contacts one Service Provider at a time`}</Text>
            </View>
            {currentOffer ? <Pressable onPress={() => { setAutoOpenedOfferIds((ids) => ids.includes(currentOffer.id) ? ids : [...ids, currentOffer.id]); setActiveOfferId(currentOffer.id); setShowProviderProfile(false); }} style={{ backgroundColor: "#FFFFFF", borderRadius: 16, borderWidth: 1, borderColor: "#C8DCD1", padding: 15, marginTop: 12 }}>
              <Text style={{ color: "#191F1C", fontWeight: "900", fontSize: 15 }}>{currentOffer?.provider?.providerProfile?.publicName || "Service Provider"}</Text>
              <Text style={{ color: "#207E52", fontSize: 11, fontWeight: "800", marginTop: 4 }}>✓ Identity verified · ★ {currentOffer?.provider?.providerProfile?.ratings?.overallIsRated ? currentOffer?.provider?.providerProfile.ratings.overall.toFixed(1) : "New Service Provider"}</Text>
              <Text style={{ color: "#59645E", fontSize: 12, marginTop: 7 }} numberOfLines={2}>{currentOffer.message || "This Service Provider is available for your request."}</Text>
              <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "900", marginTop: 10 }}>Review current offer →</Text>
            </Pressable> : null}
            {isScheduled && scheduledStartAt && Date.parse(scheduledStartAt) <= clockNow ? <>
              <Text style={{ color: "#0B2545", fontSize: 13, fontWeight: "900", marginTop: 20 }}>Choose a new service time</Text>
              <TextInput value={scheduleDateTime} onChangeText={setScheduleDateTime} placeholder="YYYY-MM-DDTHH:mm (local time)" style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#D6E0EA", borderRadius: 11, minHeight: 50, paddingHorizontal: 12, marginTop: 8, color: "#0B2545" }} />
              <Pressable onPress={() => void scheduleLiveRequest()} disabled={jobActionBusy} style={{ backgroundColor: "#0066CC", borderRadius: 13, padding: 15, alignItems: "center", marginTop: 14, opacity: jobActionBusy ? 0.5 : 1 }}>
                <Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{jobActionBusy ? "Updating..." : "Reschedule service"}</Text>
              </Pressable>
            </> : null}
            {showSchedulePrompt ? <>
              <Text style={{ color: "#0B2545", fontSize: 13, fontWeight: "900", marginTop: 20 }}>When would you like the service?</Text>
              <TextInput value={scheduleDateTime} onChangeText={setScheduleDateTime} placeholder="YYYY-MM-DDTHH:mm (local time)" style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#D6E0EA", borderRadius: 11, minHeight: 50, paddingHorizontal: 12, marginTop: 8, color: "#0B2545" }} />
              <Text style={{ color: "#59645E", fontSize: 11, marginTop: 6 }}>Choose a date and time at least 15 minutes from now.</Text>
              <Pressable onPress={() => void scheduleLiveRequest()} disabled={jobActionBusy} style={{ backgroundColor: "#0066CC", borderRadius: 13, padding: 15, alignItems: "center", marginTop: 14, opacity: jobActionBusy ? 0.5 : 1 }}>
                <Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{jobActionBusy ? "Scheduling..." : "Yes, schedule this service"}</Text>
              </Pressable>
              <Pressable onPress={() => setSchedulePromptDismissed(true)} disabled={jobActionBusy} style={{ borderWidth: 1, borderColor: "#D6E0EA", borderRadius: 13, padding: 14, alignItems: "center", marginTop: 9 }}>
                <Text style={{ color: "#40536A", fontWeight: "800" }}>No, keep searching</Text>
              </Pressable>
            </> : timedOut ? <Pressable onPress={() => setSchedulePromptDismissed(false)} style={{ alignItems: "center", paddingVertical: 15, marginTop: 12 }}>
              <Text style={{ color: "#0066CC", fontWeight: "900" }}>Schedule this service instead</Text>
            </Pressable> : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel service request" hitSlop={8} onPress={() => void cancelLiveRequest()} disabled={jobActionBusy} style={{ borderWidth: 1, borderColor: "#D14A4A", borderRadius: 13, padding: 14, alignItems: "center", marginTop: 14, opacity: jobActionBusy ? 0.5 : 1 }}>
              <Text style={{ color: "#B42318", fontWeight: "900" }}>{jobActionBusy ? "Cancelling..." : "Cancel service request"}</Text>
            </Pressable>
            {error ? <Text accessibilityRole="alert" style={{ color: "#B42318", fontSize: 12, lineHeight: 18, fontWeight: "700", textAlign: "center", marginTop: 10 }}>{error}</Text> : null}
            {notice ? <Text style={{ color: "#207E52", fontSize: 12, lineHeight: 18, fontWeight: "700", textAlign: "center", marginTop: 10 }}>{notice}</Text> : null}
          </ScrollView>);
        })() : null}
      </View>
    </Modal>
    <Modal visible={p.mode === "provider" && providerOfferReview !== null && (providerOfferReview.status !== "SELECTED" || activeProviderJobId === null)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: "#F5F7F5", paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
          {p.platformHeader}
          <>
              <View style={{ alignItems: "center", paddingTop: 12, paddingBottom: 12 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 }}>
                  <Text style={{ color: "#207E52", fontSize: 15, lineHeight: 18, fontWeight: "900" }}>✓</Text>
                  <Text style={{ color: "#207E52", fontSize: 11, fontWeight: "900", letterSpacing: 1.2 }}>OFFER SUBMITTED</Text>
                </View>
                <Text style={{ color: "#191F1C", fontSize: 22, lineHeight: 29, fontWeight: "900", textAlign: "center", marginTop: 8, paddingHorizontal: 8 }}>Your offer has been sent to {providerOfferReview?.seekerName || "the Customer"}.</Text>
              </View>

              <View style={{ backgroundColor: "#FFFFFF", borderRadius: 16, borderWidth: 1, borderColor: "#DCE7DF", padding: 16, marginTop: 2 }}>
                <Text style={{ color: "#829087", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>SERVICE</Text>
                <Text style={{ color: "#191F1C", fontSize: 19, lineHeight: 25, fontWeight: "900", marginTop: 6 }}>{providerOfferReview?.skillCategory || "Skill unavailable"}</Text>
                <View style={{ height: 1, backgroundColor: "#E6ECE8", marginVertical: 14 }} />
                {providerOfferReview?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? <View style={{ backgroundColor: "#F1F7F3", borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12 }}>
                  <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 0.8 }}>YOUR DRIVING RATE</Text>
                  <Text style={{ color: "#145B46", fontSize: 23, lineHeight: 29, fontWeight: "900", marginTop: 4 }}>R {Number(providerOfferReview?.perKilometreRateAtOffer ?? providerOfferRequest?.myResponse?.perKilometreRateAtOffer ?? 0).toFixed(2)} / km</Text>
                  <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", marginTop: 12 }}>GOOGLE MAPS TRIP DISTANCE</Text>
                  <Text style={{ color: "#191F1C", fontSize: 17, fontWeight: "900", marginTop: 4 }}>{Number(providerOfferRequest?.tripDistanceKm ?? 0).toFixed(2)} km</Text>
                  <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", marginTop: 12 }}>CALCULATED TRIP FARE</Text>
                  <Text style={{ color: "#145B46", fontSize: 22, fontWeight: "900", marginTop: 4 }}>R {(Number(providerOfferReview?.perKilometreRateAtOffer ?? providerOfferRequest?.myResponse?.perKilometreRateAtOffer ?? 0) * Number(providerOfferRequest?.tripDistanceKm ?? 0)).toFixed(2)}</Text>
                </View> : <View style={{ backgroundColor: "#F1F7F3", borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12 }}>
                  <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 0.8 }}>YOUR QUOTED HOURLY RATE</Text>
                  <Text style={{ color: "#145B46", fontSize: 23, lineHeight: 29, fontWeight: "900", marginTop: 4 }}>
                    {(providerOfferReview?.hourlyRateAtOffer ?? providerOfferRequest?.myResponse?.hourlyRateAtOffer) != null
                      ? `R ${Number(providerOfferReview?.hourlyRateAtOffer ?? providerOfferRequest?.myResponse?.hourlyRateAtOffer).toFixed(2)}/hr`
                      : "Rate unavailable"}
                  </Text>
                </View>}
              </View>

              <View style={{ backgroundColor: "#FFFFFF", borderRadius: 16, borderWidth: 1, borderColor: "#DCE7DF", padding: 16, marginTop: 12 }}>
                <Text style={{ color: "#191F1C", fontSize: 13, fontWeight: "900", letterSpacing: 0.4, marginBottom: 16 }}>OFFER PROGRESS</Text>
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
                  <View style={{ width: 22, alignItems: "center" }}>
                    <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: "#207E52", alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color: "#FFFFFF", fontSize: 13, lineHeight: 16, fontWeight: "900" }}>✓</Text>
                    </View>
                    <View style={{ width: 2, height: 28, backgroundColor: "#C9DCD0" }} />
                  </View>
                  <View style={{ flex: 1, paddingBottom: 12 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <Text style={{ color: "#191F1C", fontSize: 14, fontWeight: "900" }}>1. Submitted</Text>
                      <Text style={{ color: "#207E52", fontSize: 9, fontWeight: "900", letterSpacing: 0.6 }}>COMPLETE</Text>
                    </View>
                    <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 18, marginTop: 4 }}>Your offer was sent successfully.</Text>
                  </View>
                </View>
                {providerOfferResolution ? (
                  <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, backgroundColor: providerOfferResolution === "SELECTED" ? "#EAF5ED" : "#FFF0EF", borderWidth: 1, borderColor: providerOfferResolution === "SELECTED" ? "#B8DCC3" : "#F2C5C1", borderRadius: 12, padding: 12 }}>
                    <View style={{ width: 22, alignItems: "center", paddingTop: 1 }}>
                      <Text style={{ color: providerOfferResolution === "SELECTED" ? "#207E52" : "#B42318", fontSize: 19, lineHeight: 23, fontWeight: "900" }}>{providerOfferResolution === "SELECTED" ? "✓" : "×"}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: providerOfferResolution === "SELECTED" ? "#207E52" : "#B42318", fontSize: 14, fontWeight: "900" }}>
                        {providerOfferResolution === "SELECTED" ? "OFFER ACCEPTED" : providerOfferResolution === "CANCELLED" ? "REQUEST CANCELLED" : "OFFER DECLINED"}
                      </Text>
                      <Text style={{ color: "#191F1C", fontSize: 12, lineHeight: 18, fontWeight: "700", marginTop: 5 }}>
                        {providerOfferResolution === "SELECTED"
                          ? `${providerOfferReview?.seekerName || "The Customer"} accepted your offer.`
                          : providerOfferResolution === "CANCELLED"
                            ? `${providerOfferReview?.seekerName || "The Customer"} cancelled the request.`
                            : `${providerOfferReview?.seekerName || "The Customer"} declined your offer.`}
                      </Text>
                      <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 18, marginTop: 4 }}>
                        {providerOfferResolution === "SELECTED" ? "Opening your service workspace..." : "Returning to Service Provider Home..."}
                      </Text>
                    </View>
                  </View>
                ) : (
                                  <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, backgroundColor: "#FFF8EB", borderWidth: 1, borderColor: "#F3D9A8", borderRadius: 12, padding: 12 }}>
                                    <View style={{ width: 22, alignItems: "center", paddingTop: 4 }}>
                                      <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: "#D97706", backgroundColor: "#FFF8EB", alignItems: "center", justifyContent: "center" }}>
                                        <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: "#D97706" }} />
                                      </View>
                                    </View>
                                    <View style={{ flex: 1 }}>
                                      <Text style={{ color: "#191F1C", fontSize: 14, fontWeight: "900" }}>2. Awaiting Customer decision</Text>
                                      <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 18, marginTop: 5 }}>The Customer can accept or decline your offer.</Text>
                                      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 7 }}>
                                        <Text style={{ color: "#A85C00", fontSize: 10, fontWeight: "700" }}>Waiting for a response</Text>
                                        <Text accessibilityLabel={`Waiting for a response, ${pendingDotCount} of 3 dots`} style={{ color: "#D97706", fontSize: 13, fontWeight: "900", letterSpacing: 1.5, marginLeft: 3 }}>{ ".".repeat(pendingDotCount) }</Text>
                                      </View>
                                    </View>
                                  </View>
                )}
              </View>

              {!providerOfferResolution ? (
              <Pressable onPress={() => Alert.alert(
                "Withdraw this offer?",
                "The Customer will no longer be able to accept this offer.",
                [
                  { text: "Keep offer", style: "cancel" },
                  { text: "Withdraw offer", style: "destructive", onPress: () => void withdrawProviderOffer() },
                ],
              )} accessibilityRole="button" accessibilityLabel="Withdraw offer" accessibilityHint="Withdraw your submitted offer from this request" disabled={jobActionBusy} style={{ width: "100%", minHeight: 53, borderWidth: 1, borderColor: "#B42318", borderRadius: 14, alignItems: "center", justifyContent: "center", alignSelf: "stretch", marginTop: 14, paddingHorizontal: 15, backgroundColor: "#B42318", opacity: jobActionBusy ? 0.55 : 1, shadowColor: "#7F1D1D", shadowOpacity: 0.12, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 2 }}>
                {jobActionBusy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 13 }}>Withdraw offer</Text>}
              </Pressable>
              ) : null}
              {error && !providerOfferResolution ? <Text style={{ color: "#B42318", fontSize: 12, lineHeight: 18, textAlign: "center", marginTop: 10 }}>{error}</Text> : null}
          </>
        </ScrollView>
      </View>
    </Modal>
    <Modal visible={p.mode === "provider" && activeProviderJobId !== null} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { /* Keep the accepted service workspace open; use Cancel service for an explicit exit. */ }}>
      {(() => {
        const job = myJobs.find((item) => item.request.id === activeProviderJobId);
        if (!job) return <View style={{ flex: 1, justifyContent: "center", backgroundColor: "#F5F7F5", padding: 24 }}><ContentLoader variant="page" rows={4} /></View>;
        const seekerName = [job.seeker?.firstName, job.seeker?.lastName].filter(Boolean).join(" ") || "Customer";
        const isDrivingJob = job.request.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving";
        const activeDispute = job.disputes?.find((item) => ["OPEN", "UNDER_REVIEW"].includes(item.status));
        const disputeForPanel = activeDispute ?? (job.status === "COMPLETION_PENDING" ? undefined : job.disputes?.[0]);
        const journeyLatitude = isDrivingJob ? job.request.pickupLatitude : job.request.latitude;
        const journeyLongitude = isDrivingJob ? job.request.pickupLongitude : job.request.longitude;
        const destinationReady = journeyLatitude != null && journeyLongitude != null;
        return <View style={{ flex: 1, backgroundColor: "#F5F7F5", paddingTop: insets.top }}>
          {p.platformHeader}
          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 16 }}>
          <View style={{ marginBottom: 4 }}>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1.25 }}>SERVICE WORKSPACE</Text>
            <Text style={{ color: "#191F1C", fontSize: 26, lineHeight: 31, fontWeight: "900", letterSpacing: -0.7, marginTop: 5 }}>{job.status === "ASSESSMENT_PENDING" ? job.assessmentRequired === false ? "Ready to start service" : job.assessmentCompletedAt ? "Assessment complete · estimate pending" : "Assessment required" : job.status === "ESTIMATE_SUBMITTED" ? "Estimate awaiting review" : job.status === "ESTIMATE_REJECTED" ? "Estimate revision required" : job.status === "ESTIMATE_APPROVED" ? isDrivingJob ? "Trip fare confirmed · ready for pickup" : "Ready to start work" : job.status === "IN_PROGRESS" ? isDrivingJob ? "Trip in progress" : "Service in progress" : job.status === "COMPLETION_PENDING" ? isDrivingJob ? "Destination reached · awaiting confirmation" : "Completion awaiting review" : job.status === "DISPUTED" ? "Dispute under review" : job.status === "COMPLETED" ? "Service completed" : job.status === "CANCELLED" ? "Service cancelled" : "Selected service"}</Text>
            <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 18, marginTop: 5 }}>{job.status === "IN_PROGRESS" ? isDrivingJob ? "Drive to the destination. Confirm arrival when you reach it." : "Submit the completed work for review." : job.status === "COMPLETION_PENDING" ? isDrivingJob ? "Destination arrival reported. Waiting for the Customer to confirm the trip." : "Awaiting Customer review." : job.status === "DISPUTED" ? "The job is paused while AnySkill reviews the dispute and both parties' evidence." : job.status === "COMPLETED" ? "Service completed." : job.status === "ESTIMATE_SUBMITTED" ? "Awaiting Customer approval." : job.status === "ESTIMATE_REJECTED" ? "Revise and resubmit the estimate." : job.status === "ESTIMATE_APPROVED" ? isDrivingJob ? "Travel to the pickup address. The Customer will confirm your arrival before the trip begins." : "Start the approved work." : job.request.deliveryMode === "REMOTE" ? job.seekerArrivalConfirmedAt ? "Readiness confirmed." : "Confirm your readiness." : job.seekerArrivalConfirmedAt ? "Arrival confirmed." : job.providerArrivedAt ? "Waiting for the Customer to confirm arrival." : "Travel to the Customer."}</Text>
          </View>
          <View style={{ backgroundColor: "#FFFFFF", borderRadius: 15, borderWidth: 1, borderColor: "#E1E8E3", padding: 15, marginTop: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>SKILL</Text>
              <View style={{ backgroundColor: "#E9F7EF", borderRadius: 7, paddingHorizontal: 9, paddingVertical: 5 }}>
                <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900" }}>{job.request.deliveryMode === "REMOTE" ? "REMOTE" : "ON-SITE"}</Text>
              </View>
            </View>
            <Text style={{ color: "#191F1C", fontSize: 20, lineHeight: 25, fontWeight: "900", marginTop: 9 }}>{job.request.skillCategory}</Text>
            {isDrivingJob ? <View style={{ backgroundColor: "#F1F7F3", borderRadius: 13, padding: 13, marginTop: 12 }}>
              <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900" }}>PICKUP</Text>
              <Text style={{ color: "#191F1C", fontSize: 13, fontWeight: "800", marginTop: 4 }}>{job.request.pickupLocation || "Pickup address unavailable"}</Text>
              <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", marginTop: 12 }}>DESTINATION</Text>
              <Text style={{ color: "#191F1C", fontSize: 13, fontWeight: "800", marginTop: 4 }}>{job.request.destinationLocation || job.request.location || "Destination unavailable"}</Text>
              <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 14 }}>
                <View><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900" }}>ROUTE DISTANCE</Text><Text style={{ color: "#191F1C", fontSize: 16, fontWeight: "900", marginTop: 3 }}>{Number(job.tripDistanceKm ?? job.request.tripDistanceKm ?? 0).toFixed(2)} km</Text></View>
                <View><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900" }}>YOUR RATE</Text><Text style={{ color: "#191F1C", fontSize: 16, fontWeight: "900", marginTop: 3 }}>R {Number(job.perKilometreRate ?? 0).toFixed(2)}/km</Text></View>
                <View><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900" }}>TRIP FARE</Text><Text style={{ color: "#207E52", fontSize: 16, fontWeight: "900", marginTop: 3 }}>R {Number(job.estimatedTotal ?? 0).toFixed(2)}</Text></View>
              </View>
            </View> : null}
            {!isDrivingJob && (["ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED"].includes(job.status) || (job.status === "ASSESSMENT_PENDING" && (!!job.assessmentStartedAt || !!job.assessmentCompletedAt))) ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 16, borderWidth: 1, borderColor: "#E1E9E3", padding: 16, marginTop: 14 }}>
              {(job.status === "ASSESSMENT_PENDING" && !!job.assessmentStartedAt) || job.status === "ESTIMATE_REJECTED" ? <>
                <Text style={{ color: "#68786E", fontSize: 10, fontWeight: "900", letterSpacing: 1.15 }}>ASSESSMENT DETAILS</Text>
                <Text style={{ color: "#17251E", fontSize: 18, fontWeight: "900", letterSpacing: -0.4, marginTop: 5 }}>Work assessment</Text>
                <Text style={{ color: "#718077", fontSize: 12, lineHeight: 18, marginTop: 4 }}>Record the estimated time and describe the work required.</Text>
                <View style={{ marginTop: 19 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <Text style={{ color: "#34453B", fontSize: 10, fontWeight: "900", letterSpacing: 0.8 }}>ESTIMATED WORK HOURS</Text>
                    <Text style={{ color: "#B5473D", fontSize: 11, fontWeight: "800" }}>Required *</Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel="Select estimated work hours" accessibilityState={{ expanded: estimateHoursDropdownOpen }} onPress={() => setEstimateHoursDropdownOpen(true)} style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE6DF", borderRadius: 11, minHeight: 50, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text style={{ color: estimateHours ? "#17251E" : "#87948B", fontSize: 14, fontWeight: estimateHours ? "700" : "400" }}>{estimateHours ? `${Number(estimateHours)} ${Number(estimateHours) === 1 ? "hour" : "hours"}` : "Select hours"}</Text>
                    <Text style={{ color: "#207E52", fontSize: 19, fontWeight: "800" }}>⌄</Text>
                  </Pressable>
                  <View style={{ backgroundColor: "#F2F7F3", borderRadius: 12, padding: 13, marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: "#68786E", fontSize: 11, fontWeight: "600" }}>Estimated labour total</Text>
                      <Text style={{ color: "#718077", fontSize: 11, marginTop: 3 }}>At R {Number(job.hourlyRate).toFixed(2)} per hour</Text>
                    </View>
                    <Text style={{ color: "#207E52", fontSize: 20, fontWeight: "900", letterSpacing: -0.5 }}>R {Number(estimateHours) > 0 && Number.isFinite(Number(estimateHours)) ? (Number(estimateHours) * Number(job.hourlyRate)).toFixed(2) : "—"}</Text>
                  </View>
                </View>
                <View style={{ marginTop: 21 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <Text style={{ color: "#34453B", fontSize: 10, fontWeight: "900", letterSpacing: 0.8 }}>ASSESSMENT FINDINGS</Text>
                    <Text style={{ color: "#B5473D", fontSize: 11, fontWeight: "800" }}>Required *</Text>
                  </View>
                  <TextInput value={estimateNotes} onChangeText={setEstimateNotes} placeholder="Describe what you found, the work needed, materials or parts required, and any assumptions..." multiline style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE6DF", borderRadius: 11, minHeight: 108, padding: 12, color: "#17251E", textAlignVertical: "top", fontSize: 13, lineHeight: 19 }} />
                  <Text style={{ color: "#718077", fontSize: 11, lineHeight: 16, marginTop: 6 }}>Be clear about the work that will be included in your estimate.</Text>
                </View>
                {job.status === "ASSESSMENT_PENDING" && !!job.assessmentStartedAt && !job.assessmentCompletedAt ? <View style={{ flexDirection: "row", alignItems: "center", gap: 7, marginTop: 12 }}><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: assessmentDraftSaveStatus.startsWith("Save failed") ? "#B42318" : "#27936B" }} /><Text style={{ color: assessmentDraftSaveStatus.startsWith("Save failed") ? "#B42318" : "#718077", fontSize: 11 }}>Draft · {assessmentDraftSaveStatus}</Text></View> : null}
                
              </> : null}
              {job.status === "ESTIMATE_SUBMITTED" ? <>
                <View style={{ backgroundColor: "#E9F7EF", borderRadius: 11, padding: 12, marginTop: 12 }}>
                  <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 0.9 }}>ESTIMATE AWAITING CUSTOMER APPROVAL</Text>
                  <Text style={{ color: "#191F1C", fontSize: 23, fontWeight: "900", letterSpacing: -0.5, marginTop: 6 }}>R {Number(job.estimatedTotal ?? 0).toFixed(2)}</Text>
                  <Text style={{ color: "#53645A", fontSize: 11, marginTop: 3 }}>Final assessed labour price</Text>
                </View>
                <View style={{ marginTop: 15 }}>
                  <Text style={{ color: "#68786E", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>ASSESSMENT DETAILS</Text>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
                    <Text style={{ color: "#59645E", fontSize: 12 }}>Estimated work hours</Text>
                    <Text style={{ color: "#191F1C", fontSize: 13, fontWeight: "900" }}>{job.estimatedHours == null ? "—" : `${Number(job.estimatedHours).toFixed(2)} hours`}</Text>
                  </View>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                    <Text style={{ color: "#59645E", fontSize: 12 }}>Agreed hourly rate</Text>
                    <Text style={{ color: "#191F1C", fontSize: 13, fontWeight: "900" }}>R {Number(job.hourlyRate).toFixed(2)}/hour</Text>
                  </View>
                  <View style={{ height: 1, backgroundColor: "#E8EEE9", marginVertical: 12 }} />
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: "#191F1C", fontSize: 12, fontWeight: "800" }}>Final labour estimate</Text>
                    <Text style={{ color: "#207E52", fontSize: 16, fontWeight: "900" }}>R {Number(job.estimatedTotal ?? 0).toFixed(2)}</Text>
                  </View>
                  <Text style={{ color: "#59645E", fontSize: 10, lineHeight: 15, marginTop: 6 }}>No assessment or call-out fee.</Text>
                </View>
                <View style={{ marginTop: 16, paddingTop: 13, borderTopWidth: 1, borderTopColor: "#E8EEE9" }}>
                  <Text style={{ color: "#68786E", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>ASSESSMENT FINDINGS & WORK REQUIRED</Text>
                  <Text style={{ color: "#26372E", fontSize: 13, lineHeight: 20, marginTop: 8 }}>{job.estimateNotes?.trim() || "No assessment findings were provided."}</Text>
                </View>
                <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 14 }}>The estimate has been sent to the Customer. Wait for approval before starting the main work.</Text>
              </> : null}
              {job.estimateDecisionNote ? <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 8 }}>Customer feedback: {job.estimateDecisionNote}</Text> : null}
            </View> : null}
            {job.request.instructions ? <Text style={{ color: "#53645A", fontSize: 12, lineHeight: 18, marginTop: 9 }}>Instructions: {job.request.instructions}</Text> : null}
            {isDrivingJob ? <View style={{ borderTopWidth: 1, borderTopColor: "#E8EEE9", marginTop: 13, paddingTop: 12 }}>
              <Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900", letterSpacing: 1 }}>AGREED TRIP FARE</Text>
              <Text style={{ color: "#207E52", fontSize: 25, fontWeight: "900", letterSpacing: -0.5, marginTop: 3 }}>R {Number(job.estimatedTotal ?? 0).toFixed(2)}</Text>
              <Text style={{ color: "#59645E", fontSize: 11, marginTop: 4 }}>{Number(job.tripDistanceKm ?? job.request.tripDistanceKm ?? 0).toFixed(2)} km × R {Number(job.perKilometreRate ?? 0).toFixed(2)} / km</Text>
            </View> : <View style={{ borderTopWidth: 1, borderTopColor: "#E8EEE9", marginTop: 13, paddingTop: 12 }}>
              <Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900", letterSpacing: 1 }}>AGREED RATE</Text>
              <View style={{ flexDirection: "row", alignItems: "baseline", marginTop: 3 }}>
                <Text style={{ color: "#207E52", fontSize: 23, fontWeight: "900", letterSpacing: -0.5 }}>R {Number(job.hourlyRate).toFixed(2)}</Text>
                <Text style={{ color: "#59645E", fontSize: 11, marginLeft: 5 }}>/ hour</Text>
              </View>
              <Text style={{ color: "#59645E", fontSize: 10, marginTop: 3 }}>No assessment or call-out fee</Text>
            </View>}
            {job.status === "IN_PROGRESS" && !isDrivingJob ? <>
              <View style={{ backgroundColor: "#F2F7F3", borderRadius: 12, padding: 12, marginTop: 13 }}>
                <Text style={{ color: "#68786E", fontSize: 10, fontWeight: "900", letterSpacing: 0.8 }}>WORK TIMER</Text>
                <Text style={{ color: "#34453B", fontSize: 12, lineHeight: 18, marginTop: 5 }}>
                  {job.workSegmentStartedAt && !job.workPausedAt ? "Work timer is running. Pause it for breaks; only active work time is counted." : job.workPausedAt && !job.workSegmentStartedAt ? "Work is paused. Resume the timer before submitting the completed work." : "The work timer is not active. Refresh the service or contact support if this continues."}
                </Text>
                {(job.workSegmentStartedAt && !job.workPausedAt) || (job.workPausedAt && !job.workSegmentStartedAt) ? <Pressable accessibilityRole="button" onPress={() => void changeWorkBreak(job.request.id, !!job.workSegmentStartedAt && !job.workPausedAt)} disabled={jobActionBusy} style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#207E52", borderRadius: 10, minHeight: 43, alignItems: "center", justifyContent: "center", marginTop: 10, opacity: jobActionBusy ? 0.5 : 1 }}>
                  <Text style={{ color: "#207E52", fontWeight: "900" }}>{job.workSegmentStartedAt && !job.workPausedAt ? "Pause work" : "Resume work"}</Text>
                </Pressable> : null}
              </View>
              <Text style={{ color: "#191F1C", fontSize: 12, fontWeight: "800", marginTop: 12 }}>Completion notes (optional)</Text>
              <TextInput value={completionNotes} onChangeText={setCompletionNotes} placeholder="Add any details about the completed work (optional)..." multiline style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 11, minHeight: 100, padding: 12, color: "#191F1C", textAlignVertical: "top", marginTop: 6 }} />
              <Text style={{ color: "#191F1C", fontSize: 12, fontWeight: "800", marginTop: 12 }}>Photo evidence (optional · up to 8)</Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 7 }}>
                <Pressable onPress={() => void pickCompletionEvidence("camera")} disabled={uploadingEvidence || jobActionBusy} style={{ flex: 1, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#207E52", borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", opacity: uploadingEvidence || jobActionBusy ? 0.55 : 1 }}>
                  <Text style={{ color: "#207E52", fontWeight: "900" }}>Capture photo</Text>
                </Pressable>
                <Pressable onPress={() => void pickCompletionEvidence("library")} disabled={uploadingEvidence || jobActionBusy} style={{ flex: 1, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#207E52", borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", opacity: uploadingEvidence || jobActionBusy ? 0.55 : 1 }}>
                  <Text style={{ color: "#207E52", fontWeight: "900" }}>{uploadingEvidence ? "Uploading..." : "Upload photos"}</Text>
                </Pressable>
              </View>
              {evidenceUploadProgress ? <View style={{ marginTop: 12, padding: 11, backgroundColor: "#F3F7F4", borderRadius: 10 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <ActivityIndicator size="small" color="#207E52" />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: "#191F1C", fontSize: 12, fontWeight: "800" }}>Uploading photo {evidenceUploadProgress.current} of {evidenceUploadProgress.total}</Text>
                    <Text numberOfLines={1} style={{ color: "#59645E", fontSize: 10, marginTop: 2 }}>{evidenceUploadProgress.fileName}</Text>
                  </View>
                </View>
                <View style={{ height: 5, backgroundColor: "#DCE7DF", borderRadius: 5, overflow: "hidden", marginTop: 9 }}>
                  <View style={{ height: 5, width: `${Math.round((evidenceUploadProgress.completed / evidenceUploadProgress.total) * 100)}%`, backgroundColor: "#207E52", borderRadius: 5 }} />
                </View>
                <Text style={{ color: "#59645E", fontSize: 10, marginTop: 5 }}>{evidenceUploadProgress.completed} of {evidenceUploadProgress.total} uploaded</Text>
              </View> : null}
              {completionEvidenceAssets.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 9, marginTop: 12 }}>
                {completionEvidenceAssets.map((asset) => <View key={asset.id} style={{ width: 88 }}>
                  <View style={{ width: 88, height: 88, borderRadius: 10, overflow: "hidden", backgroundColor: "#EEF2EF" }}>
                    <Image source={{ uri: asset.uri }} style={{ width: 88, height: 88 }} resizeMode="cover" />
                    <Pressable onPress={() => setCompletionEvidenceAssets((current) => current.filter((item) => item.id !== asset.id))} disabled={uploadingEvidence || jobActionBusy} accessibilityRole="button" accessibilityLabel={`Remove ${asset.name}`} style={{ position: "absolute", top: 5, right: 5, width: 23, height: 23, borderRadius: 12, backgroundColor: "rgba(21,37,30,0.82)", alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color: "#FFFFFF", fontSize: 16, lineHeight: 19, fontWeight: "700" }}>×</Text>
                    </Pressable>
                  </View>
                  <Text numberOfLines={1} style={{ color: "#53645A", fontSize: 10, marginTop: 4 }}>{(asset.sizeBytes / 1024 / 1024).toFixed(1)} MB</Text>
                </View>)}
              </View> : null}
              {error ? <Text accessibilityRole="alert" style={{ color: "#B42318", backgroundColor: "#FEF3F2", borderRadius: 10, padding: 11, fontSize: 12, lineHeight: 18, marginTop: 10 }}>{error}</Text> : null}
              {notice ? <Text style={{ color: "#207E52", backgroundColor: "#E9F7EF", borderRadius: 10, padding: 11, fontSize: 12, lineHeight: 18, marginTop: 10 }}>{notice}</Text> : null}
            </> : null}
            {job.status === "COMPLETION_PENDING" ? <View style={{ backgroundColor: "#FFF8E8", borderRadius: 14, padding: 13, marginTop: 14 }}><Text style={{ color: "#8A5A12", fontWeight: "900" }}>{isDrivingJob ? "Destination arrival reported · Awaiting Customer confirmation" : "Completion submitted · Awaiting Customer approval"}</Text></View> : null}
            {(job.status === "COMPLETION_PENDING" || job.status === "DISPUTED" || Boolean(disputeForPanel)) ? renderDisputePanel(job.request.id, disputeForPanel, job.providerId, job.status === "COMPLETION_PENDING" && !activeDispute) : null}
          </View>
          <View style={{ backgroundColor: "#FFFFFF", borderRadius: 15, borderWidth: 1, borderColor: "#E1E8E3", padding: 15, marginTop: 12 }}>
            <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>YOUR CUSTOMER</Text>
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 12 }}>
              <View style={{ width: 60, height: 60, borderRadius: 30, overflow: "hidden", backgroundColor: "#EEF2EF", alignItems: "center", justifyContent: "center" }}>
                {job.seeker?.profilePhotoUrl ? <Image source={{ uri: job.seeker.profilePhotoUrl }} style={{ width: 60, height: 60 }} resizeMode="cover" /> : <Text style={{ color: "#7B8981", fontSize: 10, fontWeight: "700", textAlign: "center" }}>Photo{"\n"}unavailable</Text>}
              </View>
              <View style={{ flex: 1, marginLeft: 13 }}>
                <Text style={{ color: "#191F1C", fontSize: 17, fontWeight: "900" }}>{seekerName}</Text>
                <Text style={{ color: job.seeker?.identityVerified ? "#207E52" : "#8A6A27", fontSize: 11, fontWeight: "800", marginTop: 6 }}>{job.seeker?.identityVerified ? "✓ Identity verified" : "Identity not verified"}</Text>
              </View>
            </View>
          </View>
          {job.status === "COMPLETED" ? <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#B9DCC8", borderRadius: 15, padding: 15, marginTop: 12 }}>
            {job.seekerReview || ratedSeekerRequestIdsRef.current.has(job.request.id) ? <Text style={{ color: "#207E52", fontSize: 13, fontWeight: "900" }}>Your rating has been submitted.</Text> : seekerRatingDraft?.requestId === job.request.id ? <>
              <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>RATE YOUR CUSTOMER</Text>
              <Text style={{ color: "#172820", fontSize: 20, fontWeight: "900", marginTop: 8 }}>How was your experience?</Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>{[1,2,3,4,5].map((value) => <Pressable key={`seeker-${value}`} accessibilityRole="button" accessibilityLabel={`Rate Customer ${value} out of 5`} onPress={() => setSeekerRatingDraft((current) => current ? { ...current, rating: value } : current)}><Text style={{ fontSize: 30, color: value <= seekerRatingDraft.rating ? "#E5A000" : "#D7DED9" }}>★</Text></Pressable>)}</View>
              <TextInput value={seekerRatingDraft.comment} onChangeText={(value) => setSeekerRatingDraft((current) => current ? { ...current, comment: value } : current)} placeholder="Share a comment (optional)" multiline style={{ borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 12, padding: 12, minHeight: 76, textAlignVertical: "top", marginTop: 14, color: "#172820" }} />
              <Pressable accessibilityRole="button" onPress={() => void submitSeekerRating(job.request.id)} disabled={jobActionBusy} style={{ backgroundColor: "#207E52", borderRadius: 14, minHeight: 52, alignItems: "center", justifyContent: "center", marginTop: 12, opacity: jobActionBusy ? 0.5 : 1 }}><Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{jobActionBusy ? "Submitting rating..." : "Submit rating"}</Text></Pressable>
            </> : null}
          </View> : null}
          {(!job.seekerArrivalConfirmedAt && job.status !== "COMPLETED") ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 15, borderWidth: 1, borderColor: "#E1E8E3", overflow: "hidden", marginTop: 12 }}>
            {!job.seekerArrivalConfirmedAt ? <>
            <View style={{ backgroundColor: "#FFFFFF", paddingHorizontal: 15, paddingTop: 15, paddingBottom: 13, borderBottomWidth: 1, borderBottomColor: "#E8EEE9" }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 1.1 }}>{job.request.deliveryMode === "REMOTE" ? "REMOTE SERVICE" : "YOUR JOURNEY"}</Text>
                  <Text style={{ color: "#191F1C", fontSize: 19, fontWeight: "900", letterSpacing: -0.4, marginTop: 5 }}>{job.request.deliveryMode === "REMOTE" ? "Ready when you are" : "Service destination"}</Text>
                </View>
                <View style={{ backgroundColor: job.seekerArrivalConfirmedAt ? "#DDF4E7" : job.providerArrivedAt ? "#FFF0CC" : job.providerEnRouteAt ? "#DDF4E7" : "#F1F4F2", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 }}>
                  <Text style={{ color: job.seekerArrivalConfirmedAt ? "#207E52" : job.providerArrivedAt ? "#8A5A12" : "#207E52", fontSize: 9, fontWeight: "900" }}>{job.seekerArrivalConfirmedAt ? "CONFIRMED" : job.providerArrivedAt ? "ARRIVAL SENT" : job.providerEnRouteAt ? "ON THE WAY" : "NOT STARTED"}</Text>
                </View>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", marginTop: 15 }}>
                <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: "#E9F7EF", alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#207E52", fontSize: 17 }}>⌖</Text></View>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900", letterSpacing: 0.8 }}>SERVICE DESTINATION</Text>
                  <Text style={{ color: "#191F1C", fontSize: 13, lineHeight: 18, fontWeight: "800", marginTop: 3 }} numberOfLines={2}>{isDrivingJob ? job.request.pickupLocation || "Pickup address unavailable" : job.request.location || "Pinned service destination"}</Text>
                </View>
              </View>
            </View>


            </> : null}
              {destinationReady && Boolean(job.providerEnRouteAt) && !job.seekerArrivalConfirmedAt ? <>
                <View style={{ borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: "#E3EBE6" }}>
                  <MapPinPicker latitude={job.request.latitude!} longitude={job.request.longitude!} selectedLatitude={job.request.latitude} selectedLongitude={job.request.longitude} onSelect={() => undefined} readOnly {...(providerRoute?.requestId === job.request.id ? { routeCoordinates: providerRoute.coordinates } : {})} liveLatitude={providerRoute?.requestId === job.request.id ? providerRoute.origin.latitude : null} liveLongitude={providerRoute?.requestId === job.request.id ? providerRoute.origin.longitude : null} />
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 13, marginTop: 11, marginBottom: 2 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: "#207E52" }} /><Text style={{ color: "#53665C", fontSize: 10, fontWeight: "700" }}>Driving route</Text></View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: "#1684E8" }} /><Text style={{ color: "#53665C", fontSize: 10, fontWeight: "700" }}>Your live location</Text></View>
                </View>
                <Text style={{ color: "#718078", fontSize: 11, lineHeight: 16, marginTop: 5 }}>{providerRouteLoading ? "Updating route…" : providerRoute?.requestId === job.request.id ? "Live location shared while travelling." : "Route unavailable."}</Text>
              </> : job.seekerArrivalConfirmedAt && job.status !== "COMPLETED" ? null : job.request.deliveryMode === "REMOTE" ? <View style={{ backgroundColor: "#F1F6F3", borderRadius: 16, padding: 15 }}><Text style={{ color: "#207E52", fontSize: 13, fontWeight: "900" }}>No travel required</Text></View> : !job.providerEnRouteAt ? null : <View style={{ backgroundColor: "#FFF6E8", borderRadius: 16, padding: 15 }}><Text style={{ color: "#8A5A12", fontSize: 12, fontWeight: "800" }}>Route unavailable</Text><Text style={{ color: "#78551A", fontSize: 11, lineHeight: 17, marginTop: 4 }}>We could not display directions for this service location.</Text></View>}

            <View style={{ padding: 13 }}>
              {destinationReady && job.providerEnRouteAt && !job.providerArrivedAt ? <View style={{ flexDirection: "row", gap: 9, marginTop: 15 }}>
                <Pressable onPress={() => void openProviderNavigation(job.request.id, journeyLatitude!, journeyLongitude!)} disabled={jobActionBusy} style={{ flex: 1, backgroundColor: "#FFFFFF", borderWidth: 1.5, borderColor: "#207E52", borderRadius: 15, minHeight: 52, alignItems: "center", justifyContent: "center", opacity: jobActionBusy ? 0.55 : 1, flexDirection: "row", gap: 7 }}><Text style={{ color: "#207E52", fontSize: 16 }}>↗</Text><Text style={{ color: "#207E52", fontWeight: "900", fontSize: 13 }}>Navigate</Text></Pressable>
                <Pressable onPress={() => void markProviderArrived(job.request.id)} disabled={jobActionBusy} style={{ flex: 1, backgroundColor: "#207E52", borderRadius: 15, minHeight: 52, alignItems: "center", justifyContent: "center", opacity: jobActionBusy ? 0.55 : 1 }}><Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 13 }}>{jobActionBusy ? "Updating…" : "I've Arrived"}</Text></Pressable>
              </View> : null}
              {job.providerArrivedAt && !job.seekerArrivalConfirmedAt ? <View style={{ backgroundColor: "#FFF6E4", borderRadius: 14, padding: 13, marginTop: 13 }}><Text style={{ color: "#78551A", fontSize: 12, fontWeight: "900" }}>{job.request.deliveryMode === "REMOTE" ? "Waiting for Customer confirmation" : "Arrival reported · Awaiting confirmation"}</Text></View> : null}
              {job.providerArrivedAt && job.seekerArrivalConfirmedAt && job.status === "ASSESSMENT_PENDING" && job.assessmentRequired === false ? <Pressable accessibilityRole="button" accessibilityLabel="Start work" onPress={() => void startWork(job.request.id)} disabled={jobActionBusy} style={{ backgroundColor: "#207E52", borderRadius: 15, minHeight: 52, alignItems: "center", justifyContent: "center", marginTop: 13, opacity: jobActionBusy ? 0.55 : 1 }}><Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{jobActionBusy ? "Starting work..." : "Start work · one-hour limit"}</Text></Pressable> : null}
              {error ? <Text accessibilityRole="alert" style={{ color: "#B42318", backgroundColor: "#FEF3F2", borderRadius: 11, padding: 11, fontSize: 12, lineHeight: 18, marginTop: 11 }}>{error}</Text> : null}
              {notice ? <Text style={{ color: "#207E52", backgroundColor: "#E9F7EF", borderRadius: 11, padding: 11, fontSize: 12, lineHeight: 18, marginTop: 11 }}>{notice}</Text> : null}
            </View>
          </View> : null}

          {isDrivingJob && job.status === "IN_PROGRESS" ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 15, borderWidth: 1, borderColor: "#B9DCC8", padding: 14, marginTop: 12 }}>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>TRIP TO DESTINATION</Text>
            <Text style={{ color: "#191F1C", fontSize: 14, lineHeight: 20, fontWeight: "900", marginTop: 6 }}>{job.request.destinationLocation || job.request.location || "Destination address"}</Text>
            {destinationReady ? <View style={{ borderRadius: 14, overflow: "hidden", borderWidth: 1, borderColor: "#E3EBE6", marginTop: 12 }}>
              <MapPinPicker latitude={job.request.latitude!} longitude={job.request.longitude!} selectedLatitude={job.request.latitude} selectedLongitude={job.request.longitude} onSelect={() => undefined} readOnly {...(providerRoute?.requestId === job.request.id ? { routeCoordinates: providerRoute.coordinates } : {})} liveLatitude={providerRoute?.requestId === job.request.id ? providerRoute.origin.latitude : null} liveLongitude={providerRoute?.requestId === job.request.id ? providerRoute.origin.longitude : null} />
            </View> : null}
            <Pressable onPress={() => destinationReady ? void openProviderNavigation(job.request.id, job.request.latitude!, job.request.longitude!) : setError("The destination address is unavailable.")} disabled={jobActionBusy || !destinationReady} style={{ backgroundColor: "#FFFFFF", borderWidth: 1.5, borderColor: "#207E52", borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: 12, opacity: jobActionBusy || !destinationReady ? 0.5 : 1 }}>
              <Text style={{ color: "#207E52", fontWeight: "900" }}>Navigate to Destination</Text>
            </Pressable>
            <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 8 }}>{providerRouteLoading ? "Updating destination route…" : providerRoute?.requestId === job.request.id ? "Follow the route to the Customer's destination." : "Use navigation to reach the destination."}</Text>
          </View> : null}

          </ScrollView>
          <View style={{ backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E1E8E3", paddingHorizontal: 14, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 10) + 8 }}>
            {job.status === "IN_PROGRESS" && !isDrivingJob ? <Pressable accessibilityRole="button" accessibilityLabel="Work completed · Submit for review" onPress={() => void submitCompletion(job.request.id)} disabled={jobActionBusy || uploadingEvidence || !job.workSegmentStartedAt || !!job.workPausedAt} style={{ backgroundColor: "#207E52", borderRadius: 14, minHeight: 54, alignItems: "center", justifyContent: "center", marginBottom: 9, opacity: jobActionBusy || uploadingEvidence || !job.workSegmentStartedAt || !!job.workPausedAt ? 0.45 : 1 }}>
              {jobActionBusy || uploadingEvidence ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 14 }}>{job.workPausedAt || !job.workSegmentStartedAt ? "Resume work before submitting" : "Work completed · Submit for review"}</Text>}
            </Pressable> : null}
            {job.status === "IN_PROGRESS" && isDrivingJob ? <Pressable accessibilityRole="button" accessibilityLabel="Confirm arrival at destination" onPress={() => void markDrivingDestinationArrived(job.request.id)} disabled={jobActionBusy} style={{ backgroundColor: "#207E52", borderRadius: 14, minHeight: 54, alignItems: "center", justifyContent: "center", marginBottom: 9, opacity: jobActionBusy ? 0.45 : 1 }}>
              {jobActionBusy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 14 }}>I've Arrived at Destination</Text>}
            </Pressable> : null}
            {job.status === "ESTIMATE_APPROVED" && (!isDrivingJob || (!!job.providerArrivedAt && !!job.seekerArrivalConfirmedAt)) ? <Pressable accessibilityRole="button" accessibilityLabel={isDrivingJob ? "Start trip" : "Start work"} onPress={() => void startWork(job.request.id)} disabled={jobActionBusy} style={{ backgroundColor: "#207E52", borderRadius: 14, minHeight: 54, alignItems: "center", justifyContent: "center", marginBottom: 9, opacity: jobActionBusy ? 0.55 : 1 }}>
              {jobActionBusy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 14 }}>{isDrivingJob ? "Start Trip" : "Start work"}</Text>}
            </Pressable> : null}
            {job.status === "ASSESSMENT_PENDING" && job.assessmentRequired !== false && !job.assessmentStartedAt && job.providerArrivedAt && job.seekerArrivalConfirmedAt ? <Pressable accessibilityRole="button" accessibilityLabel="Start Assessment" onPress={() => void startAssessment(job.request.id)} disabled={jobActionBusy} style={{ backgroundColor: "#207E52", borderRadius: 14, minHeight: 54, alignItems: "center", justifyContent: "center", marginBottom: 9, opacity: jobActionBusy ? 0.55 : 1 }}>
              {jobActionBusy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 14 }}>Start Assessment</Text>}
            </Pressable> : null}
            {(job.status === "ASSESSMENT_PENDING" || job.status === "ESTIMATE_REJECTED") && !!job.assessmentStartedAt ? <Pressable accessibilityRole="button" accessibilityLabel="Submit assessment and estimate" onPress={() => void updateAssessmentStage(job.request.id, "complete", !!job.assessmentCompletedAt)} disabled={jobActionBusy || !estimateHours || Number(estimateHours) < 1 || !Number.isFinite(Number(estimateHours)) || estimateNotes.trim().length < 10} style={{ backgroundColor: "#207E52", borderRadius: 14, minHeight: 54, alignItems: "center", justifyContent: "center", marginBottom: 9, opacity: jobActionBusy || !estimateHours || Number(estimateHours) < 1 || !Number.isFinite(Number(estimateHours)) || estimateNotes.trim().length < 10 ? 0.45 : 1 }}>
              {jobActionBusy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 14 }}>{job.assessmentCompletedAt ? "Retry estimate submission" : "Submit assessment & estimate"}</Text>}
            </Pressable> : null}
            {(job.status === "ASSESSMENT_PENDING" || (isDrivingJob && job.status === "ESTIMATE_APPROVED")) && !job.providerEnRouteAt && !job.providerArrivedAt ? <Pressable accessibilityRole="button" accessibilityLabel={job.request.deliveryMode === "REMOTE" ? "I'm Ready" : "I'm Coming"} onPress={() => job.request.deliveryMode === "REMOTE" ? void markProviderArrived(job.request.id) : destinationReady ? void markProviderEnRoute(job.request.id) : setError("A service location is required before confirming that you are coming.")} disabled={jobActionBusy} style={{ backgroundColor: "#207E52", borderRadius: 14, minHeight: 54, alignItems: "center", justifyContent: "center", marginBottom: 9, opacity: jobActionBusy ? 0.55 : 1 }}>
              {jobActionBusy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{job.request.deliveryMode === "REMOTE" ? "I'm Ready" : "I'm Coming"}</Text>}
            </Pressable> : null}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable accessibilityRole="button" onPress={() => setContactDrawerOpen(true)} style={{ flex: 1, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#207E52", borderRadius: 14, minHeight: 50, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: "#207E52", fontWeight: "900" }}>Chat</Text>
              </Pressable>
              {["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS"].includes(job.status) ? <Pressable accessibilityRole="button" onPress={() => cancelProviderJob(job.request.id, job.request.title)} style={{ flex: 1, backgroundColor: "#FFF7F7", borderWidth: 1, borderColor: "#E7B8B8", borderRadius: 14, minHeight: 50, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: "#B42318", fontWeight: "900" }}>Cancel service</Text>
              </Pressable> : null}
            </View>
          </View>
          {estimateHoursDropdownOpen ? <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000, elevation: 20, backgroundColor: "rgba(16,26,20,0.48)", justifyContent: "flex-end" }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close hours selector" onPress={() => setEstimateHoursDropdownOpen(false)} style={{ flex: 1 }} />
            <View style={{ backgroundColor: "#FFFFFF", borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 12) + 12, maxHeight: "78%" }}>
              <View style={{ width: 38, height: 4, borderRadius: 3, backgroundColor: "#D8E0DA", alignSelf: "center", marginBottom: 17 }} />
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: "#17251E", fontSize: 18, fontWeight: "900", letterSpacing: -0.4 }}>Select work hours</Text>
                  <Text style={{ color: "#718077", fontSize: 12, marginTop: 4 }}>How long do you estimate the work will take?</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Close hours selector" onPress={() => setEstimateHoursDropdownOpen(false)} style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: "#F1F5F2", alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#526258", fontSize: 21, lineHeight: 24 }}>×</Text></Pressable>
              </View>
              <ScrollView style={{ marginTop: 15 }} contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", paddingBottom: 4 }} showsVerticalScrollIndicator>
                {Array.from({ length: 47 }, (_, index) => 1 + index * 0.5).map((hours) => <Pressable key={hours} accessibilityRole="button" accessibilityState={{ selected: estimateHours === String(hours) }} onPress={() => { setEstimateHours(String(hours)); setEstimateHoursDropdownOpen(false); }} style={{ width: "31.5%", minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: estimateHours === String(hours) ? "#207E52" : "#E0E8E2", backgroundColor: estimateHours === String(hours) ? "#E9F7EF" : "#FFFFFF", alignItems: "center", justifyContent: "center", marginBottom: 8 }}>
                  <Text style={{ color: estimateHours === String(hours) ? "#207E52" : "#34453B", fontSize: 12, fontWeight: estimateHours === String(hours) ? "900" : "700" }}>{hours} {hours === 1 ? "hour" : "hours"}</Text>
                </Pressable>)}
              </ScrollView>
              <Text style={{ color: "#7A887F", fontSize: 11, marginTop: 8 }}>Choose the closest estimate. You can review it before submitting.</Text>
            </View>
          </View> : null}
        </View>;
      })()}
    </Modal>
    <Modal visible={journeyScreen !== null} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setJourneyScreen(null)}>
      <View style={{ flex: 1, backgroundColor: "#F4F7F5", paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {p.platformHeader}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 12 }}>
          <View>
            <Text style={{ color: "#718078", fontSize: 10, fontWeight: "900", letterSpacing: 1.5 }}>YOUR SERVICE</Text>
            <Text style={{ color: "#172820", fontSize: 14, fontWeight: "800", marginTop: 3 }}>{journeyScreen?.engagementStatus === "COMPLETED" ? journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? "Trip summary" : "Service summary" : "Request tracking"}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close service tracking" onPress={() => setJourneyScreen(null)} style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: "#E8EEEA", alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: "#34483D", fontSize: 20, fontWeight: "700" }}>×</Text>
          </Pressable>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 30 }} showsVerticalScrollIndicator={false}>
          {journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" && !journeyScreen.isCancelled && journeyScreen.engagementStatus !== "COMPLETED" && journeyScreen.pickupLatitude != null && journeyScreen.pickupLongitude != null && journeyScreen.destinationLatitude != null && journeyScreen.destinationLongitude != null ? <View style={{ backgroundColor: "#E8EDE9", paddingBottom: 10 }}>
            <MapPinPicker latitude={journeyScreen.engagementStatus === "IN_PROGRESS" || journeyScreen.engagementStatus === "COMPLETION_PENDING" ? journeyScreen.destinationLatitude : journeyScreen.pickupLatitude} longitude={journeyScreen.engagementStatus === "IN_PROGRESS" || journeyScreen.engagementStatus === "COMPLETION_PENDING" ? journeyScreen.destinationLongitude : journeyScreen.pickupLongitude} selectedLatitude={journeyScreen.engagementStatus === "IN_PROGRESS" || journeyScreen.engagementStatus === "COMPLETION_PENDING" ? journeyScreen.destinationLatitude : journeyScreen.pickupLatitude} selectedLongitude={journeyScreen.engagementStatus === "IN_PROGRESS" || journeyScreen.engagementStatus === "COMPLETION_PENDING" ? journeyScreen.destinationLongitude : journeyScreen.pickupLongitude} onSelect={() => undefined} readOnly liveLatitude={journeyScreen.liveLatitude} liveLongitude={journeyScreen.liveLongitude} liveMarkerType="car" routeCoordinates={seekerRoute?.requestId === journeyScreen.requestId ? seekerRoute.coordinates : undefined} />
            <View style={{ paddingHorizontal: 16, paddingTop: 4 }}><Text style={{ color: "#207E52", fontSize: 11, fontWeight: "900" }}>{journeyScreen.engagementStatus === "IN_PROGRESS" || journeyScreen.engagementStatus === "COMPLETION_PENDING" ? "LIVE TRIP MAP · DRIVER TO DESTINATION" : "LIVE PICKUP MAP · DRIVER TO YOU"}</Text><Text style={{ color: "#53665B", fontSize: 11, marginTop: 3 }}>{journeyScreen.liveLatitude != null && journeyScreen.liveLongitude != null ? "Driver location refreshes automatically while the trip is active." : "Waiting for the Driver's live location."}</Text>{seekerRoute?.requestId === journeyScreen.requestId ? <Text style={{ color: "#123F32", fontSize: 13, fontWeight: "800", marginTop: 8 }}>Estimated arrival: {new Date(Date.now() + seekerRoute.durationSeconds * 1000).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })} · {Math.max(1, Math.ceil(seekerRoute.durationSeconds / 60))} min{seekerRoute.distanceMeters != null ? ` · ${(seekerRoute.distanceMeters / 1000).toFixed(1)} km` : ""}</Text> : journeyScreen.liveLatitude != null && journeyScreen.liveLongitude != null ? <Text style={{ color: "#53665B", fontSize: 11, marginTop: 8 }}>Calculating estimated arrival time…</Text> : null}</View>
          </View> : null}
          <View style={{ backgroundColor: "#123F32", borderRadius: 24, padding: 21, marginTop: 5, overflow: "hidden" }}>
            <View style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", backgroundColor: "rgba(255,255,255,0.13)", borderRadius: 30, paddingHorizontal: 11, paddingVertical: 7 }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: journeyScreen?.isCancelled ? "#FFB4AE" : "#9DE0B8", marginRight: 8 }} />
              <Text style={{ color: journeyScreen?.isCancelled ? "#FFD6D2" : "#D9F2E3", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 }}>{journeyScreen?.isCancelled ? "SERVICE CANCELLED" : journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? journeyScreen.engagementStatus === "COMPLETED" ? "TRIP COMPLETED" : journeyScreen.engagementStatus === "IN_PROGRESS" ? "TRIP IN PROGRESS" : journeyScreen.seekerArrivalConfirmedAt ? "PICKUP CONFIRMED" : journeyScreen.providerArrivedAt ? "DRIVER AT PICKUP" : journeyScreen.providerEnRouteAt ? "DRIVER ON THE WAY" : "TRIP CONFIRMED" : journeyScreen?.engagementStatus === "IN_PROGRESS" ? "SERVICE IN PROGRESS" : journeyScreen?.engagementStatus === "COMPLETION_PENDING" ? "AWAITING YOUR REVIEW" : journeyScreen?.engagementStatus === "ESTIMATE_SUBMITTED" ? "ACTION REQUIRED" : journeyScreen?.engagementStatus === "ASSESSMENT_PENDING" && journeyScreen?.assessmentCompletedAt ? "ESTIMATE PENDING" : journeyScreen?.engagementStatus === "ESTIMATE_APPROVED" ? "ESTIMATE APPROVED" : journeyScreen?.assessmentRequired === false && journeyScreen?.providerArrivedAt ? journeyScreen.seekerArrivalConfirmedAt ? "PROVIDER READY" : "READINESS AWAITING CONFIRMATION" : journeyScreen?.assessmentCompletedAt ? "ASSESSMENT COMPLETE" : journeyScreen?.assessmentStartedAt ? "ASSESSMENT UNDERWAY" : journeyScreen?.providerArrivedAt ? journeyScreen.deliveryMode === "REMOTE" ? "PROVIDER READY" : "PROVIDER ARRIVED" : journeyScreen?.providerEnRouteAt ? "PROVIDER ON THE WAY" : "PROVIDER SELECTED"}</Text>
            </View>
            <Text style={{ color: "#FFFFFF", fontSize: 29, lineHeight: 35, fontWeight: "900", letterSpacing: -0.8, marginTop: 19 }}>
              {journeyScreen?.isCancelled ? "This service was cancelled" : journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? journeyScreen.engagementStatus === "COMPLETED" ? "Your trip is complete" : journeyScreen.engagementStatus === "COMPLETION_PENDING" ? "Your Driver has arrived at the destination" : journeyScreen.engagementStatus === "IN_PROGRESS" ? "Your trip is underway" : journeyScreen.providerArrivedAt ? "Your Driver has arrived at pickup" : journeyScreen.providerEnRouteAt ? "Your Driver is on the way" : "Your trip is confirmed" : journeyScreen?.engagementStatus === "IN_PROGRESS" ? "Your service is underway" : journeyScreen?.engagementStatus === "COMPLETION_PENDING" ? "Review the completed work" : journeyScreen?.engagementStatus === "ESTIMATE_SUBMITTED" ? "Your estimate is ready" : journeyScreen?.engagementStatus === "ASSESSMENT_PENDING" && journeyScreen?.assessmentCompletedAt ? "Assessment complete · estimate pending" : journeyScreen?.engagementStatus === "ESTIMATE_REJECTED" ? "Estimate needs attention" : journeyScreen?.engagementStatus === "ESTIMATE_APPROVED" ? "You're ready to go" : journeyScreen?.assessmentRequired === false && journeyScreen?.providerArrivedAt ? journeyScreen.deliveryMode === "REMOTE" ? "Your Service Provider is ready" : "Your Service Provider has arrived" : journeyScreen?.assessmentCompletedAt ? "Assessment completed" : journeyScreen?.assessmentStartedAt ? "Your assessment is underway" : journeyScreen?.providerArrivedAt ? journeyScreen.deliveryMode === "REMOTE" ? "Your Service Provider is ready" : "Your Service Provider has arrived" : journeyScreen?.providerEnRouteAt ? "Your Service Provider is on the way" : "Waiting for service provider"}
            </Text>
            <Text style={{ color: "#D5E7DC", fontSize: 13, lineHeight: 21, marginTop: 9 }}>
              {journeyScreen?.isCancelled ? "This request was cancelled. Service progress is no longer active." : journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? journeyScreen.engagementStatus === "COMPLETED" ? "You confirmed the destination arrival. Your trip is complete." : journeyScreen.engagementStatus === "COMPLETION_PENDING" ? "Your Driver has reached the destination. Confirm trip completion below." : journeyScreen.engagementStatus === "IN_PROGRESS" ? "Your Driver has started the trip and is travelling to your destination." : journeyScreen.seekerArrivalConfirmedAt ? "You confirmed the pickup. Your Driver can start the trip." : journeyScreen.providerArrivedAt ? "Your Driver is at the pickup address. Confirm the pickup to begin." : journeyScreen.providerEnRouteAt ? "Your Driver is travelling to the pickup address." : `Your trip fare is confirmed at R ${Number(journeyScreen.estimatedTotal ?? 0).toFixed(2)}. Your Driver will travel to the pickup address.` : journeyScreen?.engagementStatus === "IN_PROGRESS" ? "The Service Provider has started the agreed work." : journeyScreen?.engagementStatus === "COMPLETION_PENDING" ? "Your Service Provider has submitted the service for review. Check the notes and evidence below." : journeyScreen?.engagementStatus === "ESTIMATE_SUBMITTED" ? "Review the assessment and final price below. The Service Provider can only begin the main work after you approve it." : journeyScreen?.engagementStatus === "ESTIMATE_REJECTED" ? "The Service Provider needs to review your feedback and submit a revised estimate." : journeyScreen?.engagementStatus === "ESTIMATE_APPROVED" ? "The final estimate is approved. The Service Provider can now begin the agreed work." : journeyScreen?.assessmentRequired === false ? (journeyScreen?.providerArrivedAt ? journeyScreen.seekerArrivalConfirmedAt ? "You confirmed the Service Provider is ready. They can now start the agreed service, which is capped at one billable hour." : journeyScreen.deliveryMode === "REMOTE" ? "Your Service Provider is ready for the remote service. Confirm readiness before work begins." : "Your Service Provider has arrived. Confirm arrival before work begins." : "This service does not require an assessment. Confirm the Service Provider's arrival or remote readiness before the one-hour service starts.") : journeyScreen?.assessmentCompletedAt ? "Your Service Provider has completed the assessment. They still need to submit the assessed hours and final price together. You will be asked to approve the estimate before main work begins." : journeyScreen?.assessmentStartedAt ? "Your Service Provider is assessing the work. The final estimate will appear here when it is submitted." : journeyScreen?.providerArrivedAt ? journeyScreen.deliveryMode === "REMOTE" ? "Your Service Provider is ready for the remote service. Confirm readiness before the assessment starts." : "Your Service Provider is at the service location and can begin the assessment." : journeyScreen?.providerEnRouteAt ? "Your Service Provider is travelling to you. We'll keep this screen updated as the service progresses." : journeyScreen?.deliveryMode === "REMOTE" ? "Waiting for your Service Provider to confirm they are ready for the remote service." : "The assessment has not started yet. We'll let you know when your Service Provider is on the way."}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 22, paddingTop: 16, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.18)" }}>
              <Text style={{ color: "#BFE3CC", fontSize: 11, fontWeight: "800" }}>ANY SKILL SERVICE</Text>
              <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: "#82B99A", marginHorizontal: 9 }} />
              <Text style={{ color: "#BFE3CC", fontSize: 11 }}>{journeyScreen?.engagementStatus === "COMPLETED" ? "Service completed" : "Updates appear here"}</Text>
            </View>
          </View>



          {journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" && !journeyScreen.isCancelled ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 0, padding: 17, marginTop: 0, borderWidth: 0, borderColor: "#E2EAE5" }}>
            <Text style={{ color: "#7B8981", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 }}>YOUR TRIP</Text>
            <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", marginTop: 12 }}>PICKUP</Text>
            <Text style={{ color: "#172820", fontSize: 13, fontWeight: "800", marginTop: 4 }}>{journeyScreen.pickupLocation || "Pickup address unavailable"}</Text>
            <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", marginTop: 12 }}>DESTINATION</Text>
            <Text style={{ color: "#172820", fontSize: 13, fontWeight: "800", marginTop: 4 }}>{journeyScreen.destinationLocation || journeyScreen.location || "Destination unavailable"}</Text>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 15 }}>
              <View><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900" }}>DISTANCE</Text><Text style={{ color: "#172820", fontSize: 16, fontWeight: "900", marginTop: 3 }}>{Number(journeyScreen.tripDistanceKm ?? 0).toFixed(2)} km</Text></View>
              <View><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900" }}>RATE</Text><Text style={{ color: "#172820", fontSize: 16, fontWeight: "900", marginTop: 3 }}>R {Number(journeyScreen.perKilometreRate ?? 0).toFixed(2)}/km</Text></View>
              <View><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "900" }}>TRIP FARE</Text><Text style={{ color: "#207E52", fontSize: 17, fontWeight: "900", marginTop: 3 }}>R {Number(journeyScreen.estimatedTotal ?? 0).toFixed(2)}</Text></View>
            </View>
          </View> : null}

          {!journeyScreen?.isCancelled ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 0, padding: 17, marginTop: 0, borderWidth: 0, borderColor: "#E2EAE5" }}>
            <Text style={{ color: "#7B8981", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 }}>YOUR SELECTED SERVICE PROVIDER</Text>
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 14 }}>
              <View style={{ width: 54, height: 54, borderRadius: 18, backgroundColor: "#E5F1E9", alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: "#207E52", fontSize: 21, fontWeight: "900" }}>{(journeyScreen?.providerName ?? "P").trim().split(/\s+/).slice(0,2).map((part) => part[0]?.toUpperCase()).join("")}</Text>
              </View>
              <View style={{ flex: 1, marginLeft: 13 }}>
                <Text style={{ color: "#172820", fontSize: 18, fontWeight: "900" }}>{journeyScreen?.providerName ?? "Your selected Service Provider"}</Text>
                <Text style={{ color: "#59645E", fontSize: 12, marginTop: 4 }}>{journeyScreen?.assessmentRequired !== false && journeyScreen?.skillCategory && journeyScreen.skillCategory.trim().toLocaleLowerCase("en-ZA") !== "driving" ? skillDisplayNameForSeeker(journeyScreen.skillCategory) : journeyScreen?.providerSkills?.join(" · ") || "Your selected skill Service Provider"}</Text>
                <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", marginTop: 7 }}>✓ SELECTED BY YOU</Text>
              </View>
            </View>
            {journeyScreen?.vehicle && (journeyScreen.vehicle.make || journeyScreen.vehicle.model || journeyScreen.vehicle.registration) ? <View style={{ borderTopWidth: 1, borderTopColor: "#E7EEE9", marginTop: 14, paddingTop: 13 }}>
              <Text style={{ color: "#59645E", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>DRIVER VEHICLE</Text>
              <Text style={{ color: "#172820", fontSize: 16, fontWeight: "900", marginTop: 7 }}>{[journeyScreen.vehicle.year, journeyScreen.vehicle.make, journeyScreen.vehicle.model].filter(Boolean).join(" ") || "Registered vehicle"}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                {journeyScreen.vehicle.colour ? <View style={{ backgroundColor: "#F2F6F3", paddingHorizontal: 10, paddingVertical: 8 }}><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "800" }}>COLOUR</Text><Text style={{ color: "#172820", fontSize: 12, fontWeight: "900", marginTop: 3 }}>{journeyScreen.vehicle.colour}</Text></View> : null}
                {journeyScreen.vehicle.registration ? <View style={{ backgroundColor: "#F2F6F3", paddingHorizontal: 10, paddingVertical: 8 }}><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "800" }}>REGISTRATION</Text><Text style={{ color: "#172820", fontSize: 12, fontWeight: "900", marginTop: 3 }}>{journeyScreen.vehicle.registration}</Text></View> : null}
                {journeyScreen.vehicle.passengerCapacity ? <View style={{ backgroundColor: "#F2F6F3", paddingHorizontal: 10, paddingVertical: 8 }}><Text style={{ color: "#59645E", fontSize: 9, fontWeight: "800" }}>PASSENGERS</Text><Text style={{ color: "#172820", fontSize: 12, fontWeight: "900", marginTop: 3 }}>{journeyScreen.vehicle.passengerCapacity}</Text></View> : null}
              </View>
            </View> : journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? <Text style={{ color: "#8A5A12", fontSize: 11, marginTop: 12 }}>Vehicle details are not available on the selected Driver profile.</Text> : null}
            <Pressable onPress={() => setContactDrawerOpen(true)} style={{ backgroundColor: "#EDF5F0", borderRadius: 13, minHeight: 47, alignItems: "center", justifyContent: "center", marginTop: 16 }}>
              <Text style={{ color: "#207E52", fontWeight: "900", fontSize: 13 }}>Message your Service Provider</Text>
            </Pressable>
          </View> : null}

          {!journeyScreen?.isCancelled ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 17, marginTop: 14, borderWidth: 1, borderColor: "#E2EAE5" }}>
            <Text style={{ color: "#7B8981", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 }}>SERVICE PROGRESS</Text>
            {(() => {
              const status = journeyScreen?.engagementStatus ?? "";
              const workStarted = ["IN_PROGRESS", "COMPLETION_PENDING", "COMPLETED"].includes(status);
              const workCompleted = status === "COMPLETED";
              const estimateApproved = ["ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "COMPLETED"].includes(status);
              const isDrivingTrip = journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving";
              const noAssessment = journeyScreen?.assessmentRequired === false;
              const assessmentStage = !!journeyScreen?.providerArrivedAt || !!journeyScreen?.assessmentStartedAt;
              const estimateStage = !!journeyScreen?.assessmentCompletedAt || ["ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED"].includes(status);
              const activeIndex = isDrivingTrip
                ? status === "COMPLETED" ? 5 : status === "COMPLETION_PENDING" ? 5 : journeyScreen?.workStartedAt ? 3 : journeyScreen?.seekerArrivalConfirmedAt ? 3 : journeyScreen?.providerArrivedAt ? 2 : 1
                : noAssessment ? workStarted || journeyScreen?.seekerArrivalConfirmedAt ? 2 : 1
                : workStarted || estimateApproved ? 4 : estimateStage ? 3 : assessmentStage ? 2 : 1;
              const steps = isDrivingTrip ? [
                { title: "Driver selected · trip fare agreed", detail: `You accepted R ${Number(journeyScreen?.estimatedTotal ?? 0).toFixed(2)} for ${Number(journeyScreen?.tripDistanceKm ?? 0).toFixed(2)} km at R ${Number(journeyScreen?.perKilometreRate ?? 0).toFixed(2)}/km.`, done: true },
                { title: "Driver travelling to pickup", detail: journeyScreen?.providerArrivedAt ? "Your Driver has reached the pickup address." : journeyScreen?.providerEnRouteAt ? "Your Driver is on the way to the pickup address." : "Waiting for your Driver to start travelling.", done: !!journeyScreen?.providerArrivedAt },
                { title: "Pickup confirmed", detail: journeyScreen?.seekerArrivalConfirmedAt ? "You confirmed the pickup." : journeyScreen?.providerArrivedAt ? "Confirm that your Driver has arrived at the pickup address." : "Confirm the pickup when your Driver arrives.", done: !!journeyScreen?.seekerArrivalConfirmedAt },
                { title: "Trip to destination", detail: journeyScreen?.workStartedAt ? "Your Driver is travelling to your destination." : "The trip starts after you confirm pickup.", done: !!journeyScreen?.workStartedAt },
                { title: "Driver arrives at destination", detail: journeyScreen?.workEndedAt ? "Your Driver has reported arrival at the destination." : "Waiting for your Driver to reach the destination.", done: !!journeyScreen?.workEndedAt },
                { title: "You confirm trip completion", detail: workCompleted ? "You confirmed the trip. Completion and payment processing have started." : status === "COMPLETION_PENDING" ? "Confirm that you have reached your destination." : "This step follows destination arrival.", done: workCompleted },
              ] : noAssessment ? [
                { title: "Service Provider selected · hourly rate agreed", detail: journeyScreen?.hourlyRate == null ? "You selected the Service Provider." : `You accepted R ${journeyScreen.hourlyRate.toFixed(2)} per hour. This service is capped at one billable hour.`, done: true },
                { title: journeyScreen?.deliveryMode === "REMOTE" ? "Service Provider readiness confirmed" : "Service Provider arrival confirmed", detail: journeyScreen?.seekerArrivalConfirmedAt ? "You confirmed the Service Provider is ready. The service can now start." : journeyScreen?.providerArrivedAt ? journeyScreen.deliveryMode === "REMOTE" ? "Confirm that your Service Provider is ready for the remote service." : "Confirm that your Service Provider has arrived." : journeyScreen?.deliveryMode === "REMOTE" ? "Waiting for your Service Provider to confirm remote readiness." : journeyScreen?.providerEnRouteAt ? "Your Service Provider is travelling to the service location." : "Waiting for your Service Provider to get ready.", done: !!journeyScreen?.seekerArrivalConfirmedAt },
                { title: "One-hour service", detail: status === "IN_PROGRESS" ? "Service is in progress." : status === "COMPLETION_PENDING" ? "Service submitted for your review." : workCompleted ? "Service completed." : "The Service Provider can start after you confirm readiness/arrival. Billing is capped at one hour.", done: workCompleted },
              ] : [
                { title: "Service Provider selected", detail: journeyScreen?.hourlyRate == null ? "You selected the Service Provider. The final price will be confirmed after assessment." : `You accepted R ${journeyScreen.hourlyRate.toFixed(2)} per hour. This rate is used to calculate the assessment estimate; the final total still needs your approval.`, done: true },
                { title: "Service Provider travelling", detail: journeyScreen?.providerArrivedAt ? journeyScreen.deliveryMode === "REMOTE" ? "Your Service Provider is ready for the remote service." : "Your Service Provider has arrived at the service location." : journeyScreen?.providerEnRouteAt ? "Your Service Provider is on the way." : "Waiting for your Service Provider to start travelling. We’ll notify you when they’re on the way.", done: !!journeyScreen?.providerArrivedAt },
                { title: "Assessment", detail: journeyScreen?.assessmentCompletedAt ? "Assessment completed." : journeyScreen?.assessmentStartedAt ? "Your Service Provider is assessing the work." : journeyScreen?.providerArrivedAt ? journeyScreen.seekerArrivalConfirmedAt ? "You confirmed arrival/readiness. Assessment can begin." : "Confirm your Service Provider’s arrival or remote readiness before assessment begins." : "Starts after your Service Provider arrives or confirms remote readiness.", done: !!journeyScreen?.assessmentCompletedAt },
                { title: "Assessed hours & final price", detail: status === "ESTIMATE_SUBMITTED" ? "Review the assessed hours and final total. Approve it before main work begins." : status === "ESTIMATE_REJECTED" ? "Your Service Provider is revising the hours and total for your approval." : estimateApproved ? "You approved the assessed hours and final price." : "Your Service Provider submits the assessed hours and final total together. You approve the total before main work begins.", done: estimateApproved },
                { title: "Main work", detail: status === "IN_PROGRESS" ? "Your Service Provider is carrying out the work." : status === "COMPLETION_PENDING" ? "Your Service Provider submitted the work for your review." : workCompleted ? "Work completed." : "Begins only after you approve the final price.", done: workCompleted },
              ];
              return steps.map((step, index) => {
                const active = index === activeIndex && !step.done;
                return <View key={step.title} style={{ flexDirection: "row", minHeight: index === steps.length - 1 ? 42 : 66, backgroundColor: active ? "#F0F8F3" : "transparent", borderRadius: 12, borderWidth: active ? 1 : 0, borderColor: active ? "#8BC6A1" : "transparent", paddingHorizontal: active ? 8 : 0, paddingTop: active ? 8 : 0, marginBottom: active ? 5 : 0 }}>
                  <View style={{ width: 27, alignItems: "center" }}>
                    <View style={{ width: 25, height: 25, borderRadius: 13, backgroundColor: step.done ? "#207E52" : active ? "#207E52" : "#EEF2EF", borderWidth: active ? 2 : step.done ? 0 : 1, borderColor: active ? "#A9D9B9" : "#D9E2DC", alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color: step.done || active ? "#FFFFFF" : "#7B8981", fontSize: 11, fontWeight: "900" }}>{step.done ? "✓" : String(index + 1)}</Text>
                    </View>
                    {index < steps.length - 1 ? <View style={{ width: 2, flex: 1, minHeight: 28, backgroundColor: step.done ? "#A7D3B8" : "#E5EBE7" }} /> : null}
                  </View>
                  <View style={{ flex: 1, paddingLeft: 11, paddingBottom: 12 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <Text style={{ color: step.done ? "#207E52" : active ? "#14563F" : "#26372E", fontSize: 13, fontWeight: "900", flexShrink: 1 }}>{step.title}</Text>
                      {step.done ? <Text style={{ color: "#207E52", fontSize: 9, fontWeight: "900", letterSpacing: 0.7 }}>COMPLETED</Text> : active ? <Text style={{ color: "#207E52", backgroundColor: "#D9F0E1", overflow: "hidden", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, fontSize: 9, fontWeight: "900", letterSpacing: 0.6 }}>CURRENT STEP</Text> : <Text style={{ color: "#9AA59E", fontSize: 9, fontWeight: "800", letterSpacing: 0.6 }}>UP NEXT</Text>}
                    </View>
                    <Text style={{ color: active ? "#40584B" : "#748179", fontSize: 11, lineHeight: 16, marginTop: 3 }}>{step.detail}</Text>
                  </View>
                </View>;
              });
            })()}
          </View> : null}

          {!journeyScreen?.isCancelled && journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") !== "driving" && journeyScreen?.assessmentRequired !== false ? <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 17, marginTop: 14, borderWidth: 1, borderColor: "#E2EAE5" }}>
            <Text style={{ color: "#7B8981", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 }}>ASSESSMENT</Text>
            <Text style={{ color: "#172820", fontSize: 16, fontWeight: "900", marginTop: 9 }}>No additional assessment fee</Text>
            <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 5 }}>Your agreed hourly rate is used for assessment pricing. You approve the final total before main work begins.</Text>
          </View> : null}

          {journeyScreen?.engagementStatus !== "COMPLETED" && journeyScreen?.providerArrivedAt && !journeyScreen.seekerArrivalConfirmedAt ? <View style={{ backgroundColor: "#E9F7EF", borderRadius: 16, padding: 15, marginTop: 14 }}>
            <Primary label={jobActionBusy ? "Confirming..." : journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? "Confirm Driver at Pickup" : journeyScreen.deliveryMode === "REMOTE" ? "Confirm Service Provider is Ready" : "Confirm Service Provider Arrival"} onPress={() => void confirmProviderArrival(journeyScreen.requestId)} disabled={jobActionBusy} />
          </View> : null}

          {!journeyScreen?.isCancelled && journeyScreen?.engagementStatus === "ESTIMATE_SUBMITTED" ? <View style={{ backgroundColor: "#F1F8F3", borderRadius: 20, borderWidth: 1, borderColor: "#B9DCC8", padding: 17, marginTop: 14 }}>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1.1 }}>YOUR APPROVAL IS REQUIRED</Text>
            <Text style={{ color: "#172820", fontSize: 24, fontWeight: "900", marginTop: 8 }}>R {Number(journeyScreen.estimatedTotal ?? 0).toFixed(2)}</Text>
            <Text style={{ color: "#59645E", fontSize: 11, marginTop: 4 }}>Final assessed price</Text>
            <View style={{ height: 1, backgroundColor: "#DCEAE0", marginVertical: 13 }} />
            <Text style={{ color: "#40584B", fontSize: 12, lineHeight: 19 }}>Estimated labour: {journeyScreen.estimatedHours == null ? "—" : journeyScreen.estimatedHours.toFixed(2) + " hours"} × agreed hourly rate R {Number(journeyScreen.hourlyRate ?? 0).toFixed(2)} = R {Number(journeyScreen.estimatedTotal ?? 0).toFixed(2)}</Text>
            <Text style={{ color: "#40584B", fontSize: 12, lineHeight: 19, marginTop: 3 }}>No call-out or assessment fee applies.</Text>
            {journeyScreen.estimateNotes ? <Text style={{ color: "#26372E", fontSize: 12, lineHeight: 19, marginTop: 12 }}>{journeyScreen.estimateNotes}</Text> : null}
            <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 12 }}>You accepted the Service Provider's rate when selecting the offer. This is a separate decision: approving confirms the assessed hours, scope and final total. Main work remains locked until you approve.</Text>
            <Primary label={jobActionBusy ? "Processing approval..." : "Approve final price"} onPress={() => void decideEstimate(journeyScreen.requestId, true)} disabled={jobActionBusy} />
          </View> : null}

          {completedRequestAwaitingRating && journeyScreen && ratingDraft?.requestId === journeyScreen.requestId ? <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#B9DCC8", borderRadius: 18, padding: 17, marginTop: 14 }}>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1.1 }}>RATE YOUR SERVICE PROVIDER</Text>
            <Text style={{ color: "#172820", fontSize: 21, fontWeight: "900", marginTop: 8 }}>Rate the Service Provider</Text>
            <Text style={{ color: "#59645E", fontSize: 12, marginTop: 5 }}>{journeyScreen.providerName}</Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 16 }}>{[1,2,3,4,5].map((value) => <Pressable key={`provider-${value}`} accessibilityRole="button" accessibilityLabel={`Rate Service Provider ${value} out of 5`} onPress={() => setRatingDraft((current) => current ? { ...current, skillRating: value, platformRating: value } : current)}><Text style={{ fontSize: 30, color: value <= ratingDraft.skillRating ? "#E5A000" : "#D7DED9" }}>★</Text></Pressable>)}</View>
            <TextInput value={ratingDraft.comment} onChangeText={(value) => setRatingDraft((current) => current ? { ...current, comment: value } : current)} placeholder="Share a comment (optional)" multiline style={{ borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 12, padding: 12, minHeight: 76, textAlignVertical: "top", marginTop: 14, color: "#172820" }} />
            <Primary label={jobActionBusy ? "Submitting rating..." : "Submit rating"} onPress={() => void submitProviderRating(journeyScreen.requestId)} disabled={jobActionBusy} />
          </View> : null}
          {!journeyScreen?.isCancelled && journeyScreen?.engagementStatus === "COMPLETED" ? <View style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE7DF", padding: 17, marginTop: 14 }}>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1.1 }}>JOB PAYMENT</Text>
            <Text style={{ color: "#172820", fontSize: 20, fontWeight: "900", marginTop: 8 }}>R {Number(journeyScreen.finalAmountDue ?? 0).toFixed(2)}</Text>
            {journeyScreen.paymentStatus === "PAYSTACK_PAID" || journeyScreen.paymentStatus === "SIMULATED_PAID" ? <>
              <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "800", marginTop: 7 }}>Payment confirmed</Text>
              <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 4 }}>The Service Provider's 90% payout is tracked separately and is not marked as transferred until settlement is confirmed.</Text>
            </> : journeyScreen.paymentStatus === "PAYSTACK_PENDING" ? <>
              <Text style={{ color: "#9A6700", fontSize: 12, fontWeight: "800", marginTop: 7 }}>Payment confirmation pending</Text>
              <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 4 }}>Paystack is still confirming this payment. Do not start another charge.</Text>
              <Secondary label={jobActionBusy ? "Refreshing..." : "Refresh payment status"} onPress={() => void refreshPaymentStatus()} />
            </> : <>
              <Text style={{ color: "#9A6700", fontSize: 12, fontWeight: "800", marginTop: 7 }}>Payment not yet confirmed</Text>
              <Text style={{ color: "#59645E", fontSize: 11, lineHeight: 17, marginTop: 4 }}>The job is complete, but payment still needs to be collected. You can retry with your saved Paystack card.</Text>
              <Primary label={jobActionBusy ? "Starting payment..." : "Retry payment"} onPress={() => void retryCompletedJobPayment(journeyScreen.requestId)} disabled={jobActionBusy} />
              {savedPaymentMethods.filter((method) => method.status === "ACTIVE").length > 1 && !savedPaymentMethods.some((method) => method.status === "ACTIVE" && method.isDefault)
                ? <Text style={{ color: "#59645E", fontSize: 11, marginTop: 8 }}>Choose a default card in Profile before retrying.</Text>
                : savedPaymentMethods.every((method) => method.status !== "ACTIVE")
                  ? <Text style={{ color: "#59645E", fontSize: 11, marginTop: 8 }}>Add a saved card in Profile if you do not have one yet.</Text>
                  : null}
            </>}
          </View> : null}

          {!journeyScreen?.isCancelled && journeyScreen?.engagementStatus === "COMPLETION_PENDING" ? journeyScreen.completionSubmissions.filter((submission) => submission.status === "PENDING").map((submission) => <View key={submission.id} style={{ backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E2EAE5", borderRadius: 20, padding: 17, marginTop: 14 }}>
            {journeyScreen?.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? <>
              <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>DESTINATION ARRIVAL</Text>
              <Text style={{ color: "#172820", fontSize: 19, fontWeight: "900", marginTop: 8 }}>Your Driver has arrived at the destination</Text>
              <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 19, marginTop: 10 }}>Confirm that you have reached your destination and the trip is complete. This confirmation finalises the trip and records the fare for payment.</Text>
              <Primary label={jobActionBusy ? "Confirming trip..." : "Confirm Trip Completed"} onPress={() => void reviewCompletion(journeyScreen.requestId, submission.id, true)} disabled={jobActionBusy} />
            </> : <>
            <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>COMPLETION REVIEW</Text>
            <Text style={{ color: "#172820", fontSize: 19, fontWeight: "900", marginTop: 8 }}>Your Service Provider says the work is complete</Text>
            <Text style={{ color: "#829087", fontSize: 10, marginTop: 5 }}>Submitted {new Date(submission.submittedAt).toLocaleString()}</Text>
            <Text style={{ color: "#26372E", fontSize: 13, lineHeight: 21, marginTop: 13 }}>{submission.notes}</Text>
            {submission.evidenceAssets?.map((asset, index) => <Pressable key={asset.id} onPress={async () => { try { const result = await apiRequest<{url:string}>("/marketplace/media/" + asset.id + "/url", {}, true); await Linking.openURL(result.url); } catch (e) { setError(e instanceof Error ? e.message : "Could not open evidence photo."); } }} style={{ marginTop: 10 }}><Text style={{ color: "#207E52", fontWeight: "800" }}>View photo evidence {index + 1} · {asset.originalName}</Text></Pressable>)}
            {submission.evidenceUrls.map((url, index) => <Text key={url} style={{ color: "#59645E", fontSize: 11, marginTop: 6 }}>Legacy evidence link {index + 1}: {url}</Text>)}
            <Text style={{ color: "#59645E", fontSize: 12, lineHeight: 19, marginTop: 13 }}>Review the Service Provider's notes and photos. Approving marks the service complete and records the amount due. Payment is not taken in this review step; the Service Provider's 90% payout remains pending until payment is successfully confirmed.</Text>
            <Text style={{ color: "#26372E", fontSize: 12, fontWeight: "800", marginTop: 13 }}>Need corrections? Explain what still needs attention.</Text>
            <TextInput value={completionReviewNote} onChangeText={setCompletionReviewNote} placeholder="Describe the work that needs correction (at least 10 characters)..." multiline style={{ borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 13, padding: 13, minHeight: 84, textAlignVertical: "top", marginTop: 8, color: "#172820", backgroundColor: "#FAFCFA" }} />
            <Primary label={jobActionBusy ? "Processing..." : "Approve completed work"} onPress={() => void reviewCompletion(journeyScreen.requestId, submission.id, true)} disabled={jobActionBusy} />
            <Secondary label="Request corrections" onPress={() => { if (!jobActionBusy && completionReviewNote.trim().length >= 10) void reviewCompletion(journeyScreen.requestId, submission.id, false); }} />
            </>}
          </View>) : null}
          {!journeyScreen?.isCancelled && journeyScreen && (journeyScreen.engagementStatus === "COMPLETION_PENDING" || journeyScreen.engagementStatus === "DISPUTED" || Boolean(journeyScreen.disputes?.length))
            ? (() => {
                const activeDispute = journeyScreen.disputes?.find((item) => ["OPEN", "UNDER_REVIEW"].includes(item.status));
                const disputeForPanel = activeDispute ?? (journeyScreen.engagementStatus === "COMPLETION_PENDING" ? undefined : journeyScreen.disputes?.[0]);
                return renderDisputePanel(journeyScreen.requestId, disputeForPanel, journeyScreen.providerId, journeyScreen.engagementStatus === "COMPLETION_PENDING" && !activeDispute);
              })()
            : null}

          {!journeyScreen?.isCancelled && journeyScreen?.engagementStatus !== "COMPLETED" ? (
            <>
              <Pressable onPress={() => setContactDrawerOpen(true)} style={{ backgroundColor: "#207E52", borderRadius: 15, minHeight: 55, alignItems: "center", justifyContent: "center", marginTop: 16 }}>
                <Text style={{ color: "#FFFFFF", fontSize: 14, fontWeight: "900" }}>Open service chat</Text>
              </Pressable>
              <Pressable onPress={() => journeyScreen && cancelSeekerJourney(journeyScreen.requestId, journeyScreen.title)} style={{ borderWidth: 1, borderColor: "#E7C6C3", borderRadius: 14, minHeight: 50, alignItems: "center", justifyContent: "center", marginTop: 14, backgroundColor: "#FFF9F8" }}>
                <Text style={{ color: "#B42318", fontWeight: "900" }}>Cancel service</Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
    <Modal visible={contactDrawerOpen} transparent animationType="slide" onRequestClose={() => setContactDrawerOpen(false)}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(10,25,18,0.42)" }}>
        <Pressable onPress={() => setContactDrawerOpen(false)} style={{ flex: 1 }} accessibilityLabel="Close contact drawer" />
        <View style={{ backgroundColor: "#FFFFFF", borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 12, paddingTop: 12, paddingBottom: insets.bottom + 16, maxHeight: "82%" }}>
          <View style={{ alignSelf: "center", width: 42, height: 5, borderRadius: 3, backgroundColor: "#D6E0D9", marginBottom: 17 }} />
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View><Text style={{ color: "#191F1C", fontSize: 20, fontWeight: "900" }}>Contact {p.mode === "provider" ? "Customer" : "Service Provider"}</Text><Text style={{ color: "#59645E", fontSize: 12, marginTop: 4 }}>This conversation belongs to the active service.</Text></View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close contact options" hitSlop={8} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 8 }} onPress={() => setContactDrawerOpen(false)}><Text style={{ color: "#207E52", fontWeight: "900" }}>Close</Text></Pressable>
          </View>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={"Call " + (p.mode === "provider" ? "Customer" : "Service Provider")} onPress={() => { const phone = p.mode === "provider" ? myJobs.find((item) => item.request.id === activeProviderJobId)?.seeker?.phone : journeyScreen?.phone; if (phone) void Linking.openURL("tel:" + phone).catch(() => setError("Could not open the phone dialler.")); else setError("A phone number is not available for this contact."); }} style={{ flex: 1, backgroundColor: "#E9F7EF", borderRadius: 13, padding: 13, alignItems: "center" }}>
              <Text style={{ color: "#207E52", fontWeight: "900" }}>Call</Text>
            </Pressable>

          </View>
          <Text style={{ color: "#191F1C", fontSize: 14, fontWeight: "900", marginTop: 18, marginBottom: 9 }}>Service chat</Text>
          {serviceChatHasOlder ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Load earlier service chat messages" accessibilityState={{ disabled: serviceChatOlderLoading, busy: serviceChatOlderLoading }} disabled={serviceChatOlderLoading} onPress={() => void loadOlderServiceChatMessages()} style={{ alignSelf: "center", paddingVertical: 8, paddingHorizontal: 12 }}>
              <Text style={{ color: "#207E52", fontSize: 12, fontWeight: "800" }}>{serviceChatOlderLoading ? "Loading earlier messages..." : "Load earlier messages"}</Text>
            </Pressable>
          ) : null}
          <ScrollView style={{ maxHeight: 230 }} contentContainerStyle={{ paddingBottom: 8 }}>
            {serviceChatLoading && serviceChatMessages.length === 0 ? <ContentLoader variant="compact" rows={3} /> : serviceChatMessages.length === 0 ? <Text style={{ color: "#59645E", fontSize: 12, paddingVertical: 18 }}>No messages yet. Start the conversation to coordinate arrival and access.</Text> : serviceChatMessages.map((message) => <View key={message.id} style={{ alignSelf: message.isMine ? "flex-end" : "flex-start", maxWidth: "88%", backgroundColor: message.isMine ? "#E5F3EA" : "#F1F4F2", borderRadius: 13, padding: 10, marginBottom: 8 }}><Text style={{ color: "#24352C", fontSize: 12, lineHeight: 18 }}>{message.body}</Text><Text style={{ color: "#718078", fontSize: 9, marginTop: 4 }}>{new Date(message.createdAt).toLocaleString()}</Text></View>)}
          </ScrollView>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 }}>
            <TextInput accessibilityLabel="Write a service message" value={serviceChatDraft} onChangeText={setServiceChatDraft} placeholder="Write a message..." multiline style={{ flex: 1, minHeight: 48, maxHeight: 100, borderWidth: 1, borderColor: "#DCE7DF", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: "#191F1C" }} />
            <Pressable accessibilityRole="button" accessibilityLabel="Send service message" accessibilityState={{ disabled: serviceChatBusy || !serviceChatDraft.trim() || !activeChatRequestId, busy: serviceChatBusy }} disabled={serviceChatBusy || !serviceChatDraft.trim() || !activeChatRequestId} onPress={() => activeChatRequestId && void sendServiceChatMessage(activeChatRequestId)} style={{ backgroundColor: "#207E52", opacity: serviceChatBusy || !serviceChatDraft.trim() || !activeChatRequestId ? 0.5 : 1, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 15 }}><Text style={{ color: "#FFFFFF", fontWeight: "900" }}>{serviceChatBusy ? "..." : "Send"}</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>
  </View>;
}

function RatingScreen(p: {
  role: "provider" | "seeker";
  personName: string;
  serviceTitle: string;
  rating: number;
  comment: string;
  busy: boolean;
  error: string;
  notice: string;
  onRatingChange: (value: number) => void;
  onCommentChange: (value: string) => void;
  onSubmit: () => void;
  onDismiss: () => void;
}) {
  const isProvider = p.role === "provider";
  return <View style={{ flex: 1, backgroundColor: "#F5F7F5" }}>
    <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 18, paddingTop: 12 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close rating" onPress={p.onDismiss} hitSlop={12} style={{ padding: 8 }}>
        <Text style={{ color: "#34483D", fontSize: 26, fontWeight: "700" }}>×</Text>
      </Pressable>
    </View>
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", paddingHorizontal: 22, paddingVertical: 16 }} keyboardShouldPersistTaps="handled">
      <View style={{ width: "100%", maxWidth: 480, alignSelf: "center", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE8E0", padding: 22 }}>
        <Text style={{ color: "#207E52", fontSize: 10, fontWeight: "900", letterSpacing: 1.3 }}>{isProvider ? "RATE YOUR SERVICE PROVIDER" : "RATE YOUR CUSTOMER"}</Text>
        <Text style={{ color: "#191F1C", fontSize: 25, lineHeight: 31, fontWeight: "900", marginTop: 12 }}>How was your experience?</Text>
        <Text style={{ color: "#59645E", fontSize: 14, marginTop: 10 }}>{p.personName}</Text>
        <Text style={{ color: "#87938C", fontSize: 12, marginTop: 4 }}>{p.serviceTitle}</Text>
        <Text style={{ color: "#26372E", fontSize: 13, fontWeight: "800", marginTop: 26 }}>Your rating</Text>
        <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
          {[1, 2, 3, 4, 5].map((value) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Rate ${isProvider ? "Service Provider" : "Customer"} ${value} out of 5`} onPress={() => p.onRatingChange(value)}><Text style={{ fontSize: 36, color: value <= p.rating ? "#E5A000" : "#D7DED9" }}>★</Text></Pressable>)}
        </View>
        <TextInput value={p.comment} onChangeText={p.onCommentChange} placeholder="Share a comment (optional)" multiline maxLength={1500} style={{ borderWidth: 1, borderColor: "#DCE7DF", padding: 13, minHeight: 100, textAlignVertical: "top", marginTop: 22, color: "#172820" }} />
        {p.error ? <Text accessibilityRole="alert" style={{ color: "#B42318", backgroundColor: "#FEF3F2", padding: 11, fontSize: 12, lineHeight: 18, marginTop: 14 }}>{p.error}</Text> : null}
        {p.notice ? <Text style={{ color: "#207E52", backgroundColor: "#E9F7EF", padding: 11, fontSize: 12, lineHeight: 18, marginTop: 14 }}>{p.notice}</Text> : null}
        <Pressable accessibilityRole="button" onPress={p.onSubmit} disabled={p.busy} style={{ backgroundColor: "#207E52", minHeight: 54, alignItems: "center", justifyContent: "center", marginTop: 20, opacity: p.busy ? 0.5 : 1 }}>
          <Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 14 }}>{p.busy ? "Submitting rating..." : "Submit rating"}</Text>
        </Pressable>
      </View>
    </ScrollView>
  </View>;
}

function Primary(p: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={p.label} accessibilityState={{ disabled: Boolean(p.disabled) }} onPress={p.onPress} disabled={p.disabled} style={[s.primary, p.disabled && { opacity: 0.45 }]}><Text style={s.primaryText}>{p.label}</Text></Pressable>;
}
function Secondary(p: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={p.label} accessibilityState={{ disabled: Boolean(p.disabled) }} onPress={p.onPress} disabled={p.disabled} style={[s.secondary, p.disabled && { opacity: 0.45 }]}><Text style={s.secondaryText}>{p.label}</Text></Pressable>;
}

const requestForm = StyleSheet.create({
  title: { color: "#191F1C", fontSize: 23, lineHeight: 29, fontWeight: "700", letterSpacing: -0.55 },
  step: { color: "#207E52", fontSize: 10, fontWeight: "700", letterSpacing: 0.8 },
  helper: { color: "#59645E", fontSize: 13, lineHeight: 20, marginTop: 5, marginBottom: 10 },
  label: { color: "#191F1C", fontSize: 13, fontWeight: "700", letterSpacing: 0, marginTop: 19, marginBottom: 8 },
  input: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, minHeight: 56, paddingHorizontal: 15, color: "#191F1C", fontSize: 16 },
  multiline: { minHeight: 120, paddingTop: 14, textAlignVertical: "top", lineHeight: 22 },
  servicePicker: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, minHeight: 58, paddingHorizontal: 15, flexDirection: "row", alignItems: "center" },
  photoAction: { flex: 1, minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, backgroundColor: "#FFFFFF" },
  photoActionPrimary: { backgroundColor: "#E9F7EF", borderColor: "#B9DFC7" },
  thumbnail: { width: 78, height: 78, borderRadius: 12, backgroundColor: "#EFF3F0" },
  thumbnailRemove: { position: "absolute", top: -7, right: -7, width: 28, height: 28, borderRadius: 14, backgroundColor: "#191F1C", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#FFFFFF" },
  choice: { flex: 1, minHeight: 50, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, paddingHorizontal: 9, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" },
  choiceActive: { borderColor: "#32BB78", backgroundColor: "#E9F7EF" },
  choiceText: { color: "#59645E", fontSize: 13, fontWeight: "600" },
  choiceTextActive: { color: "#207E52", fontWeight: "700" },
  radius: { flex: 1, minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: "#DDE5DF", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  radiusActive: { borderColor: "#32BB78", backgroundColor: "#E9F7EF" },
  locationWrap: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, backgroundColor: "#FFFFFF", paddingHorizontal: 13, minHeight: 56, width: "100%", alignSelf: "stretch" },
  locationWrapSelected: { borderColor: "#32BB78" },
  divider: { marginTop: 14, paddingBottom: 18, borderBottomWidth: 1, borderBottomColor: "#E8EEE9", gap: 9, width: "100%", alignSelf: "stretch" },
  reassurance: { marginTop: 18, marginBottom: 4, paddingHorizontal: 15, paddingVertical: 13, backgroundColor: "#E9F7EF", borderRadius: 14 },
  reassuranceTitle: { color: "#207E52", fontSize: 13, fontWeight: "700" },
  reassuranceBody: { color: "#59645E", fontSize: 13, lineHeight: 20, marginTop: 5 },
  reviewSection: { paddingHorizontal: 16, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: "#E8EEE9" },
});

const s = StyleSheet.create({
  skillChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8, marginBottom: 8 },
  skillChip: { borderWidth: 1, borderColor: "#D7E2EA", backgroundColor: "#FFFFFF", borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 },
  skillChipActive: { borderColor: "#0066CC", backgroundColor: "#EAF3FF" },
  skillChipText: { color: "#27445D", fontSize: 12, fontWeight: "600" },
  skillChipTextActive: { color: "#0066CC" },
  addSkillButton: { alignSelf: "flex-start", backgroundColor: "#0B2545", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, marginTop: 4 },
  addSkillText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  selectedSkill: { color: "#1B5E20", fontSize: 12, fontWeight: "700", marginTop: 6 },
  container: { flex: 1, backgroundColor: C.bg },
  header: { paddingHorizontal: 10, paddingTop: 15, paddingBottom: 18, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.border },
  back: { color: C.primary, fontWeight: "800", fontSize: 13, marginBottom: 14 },
  heading: { color: C.ink, fontSize: 28, fontWeight: "800", letterSpacing: -0.65 },
  subheading: { color: C.muted, marginTop: 6, fontSize: 13, lineHeight: 19 },
  modeRow: { flexDirection: "row", gap: 9, paddingHorizontal: 14, paddingVertical: 13, backgroundColor: C.surface },
  modeButton: { flex: 1, borderRadius: 999, borderWidth: 1, borderColor: C.border, paddingVertical: 12, paddingHorizontal: 9, alignItems: "center", backgroundColor: "#FAFCFA" },
  modeActive: { borderColor: C.primary, backgroundColor: "#E9F7EF" },
  modeText: { color: C.muted, fontWeight: "700", fontSize: 12 },
  modeTextActive: { color: C.primary },
  content: { paddingHorizontal: 0, paddingTop: 12, paddingBottom: 40 },
  section: { color: C.ink, fontSize: 23, lineHeight: 29, fontWeight: "900", letterSpacing: -0.55, marginTop: 10 },
  sectionSmall: { color: C.ink, fontSize: 14, fontWeight: "800", marginTop: 15 },
  offerCard: { backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, borderRadius: 11, padding: 12, marginTop: 10 },
  offerTitle: { color: C.ink, fontSize: 13, fontWeight: "800" },
  helper: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6, marginBottom: 12 },
  label: { color: C.ink, fontSize: 13, fontWeight: "800", marginTop: 15, marginBottom: 7 },
  input: { backgroundColor: "#FBFCFB", borderWidth: 1, borderColor: C.border, borderRadius: 13, minHeight: 52, paddingHorizontal: 14, color: C.ink, fontSize: 16 },
  multiline: { minHeight: 110, paddingTop: 12, textAlignVertical: "top" },
  choiceRow: { flexDirection: "row", gap: 7, marginTop: 6, marginBottom: 12 },
  choice: { flex: 1, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, alignItems: "center", backgroundColor: C.surface },
  choiceActive: { borderColor: C.primary, backgroundColor: "#E9F7EF" },
  choiceText: { color: C.muted, fontWeight: "700", fontSize: 11 },
  choiceTextActive: { color: C.primary },
  availability: { borderWidth: 1, borderColor: C.border, borderRadius: 11, padding: 13, marginTop: 12, backgroundColor: C.surface },
  availabilityText: { color: C.primary, fontWeight: "800", fontSize: 12 },
  notificationCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, marginTop: 8 },
  notice: { backgroundColor: C.warning, borderRadius: 13, padding: 13, marginVertical: 12 },
  noticeTitle: { color: C.warningInk, fontWeight: "800", fontSize: 13, marginBottom: 4 },
  noticeText: { color: C.warningInk, fontSize: 12, lineHeight: 18 },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 18, padding: 17, marginTop: 13, shadowColor: "#173B2C", shadowOpacity: 0.035, shadowRadius: 9, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
  highlight: { borderColor: C.primary, borderWidth: 2 },
  cardTitle: { color: C.ink, fontSize: 16, fontWeight: "800" },
  meta: { color: C.muted, fontSize: 11, marginTop: 6 },
  body: { color: C.ink, fontSize: 13, lineHeight: 19, marginTop: 10 },
  response: { color: C.primary, fontSize: 12, fontWeight: "700", marginTop: 12 },
  primary: { backgroundColor: C.primary, borderRadius: 14, minHeight: 53, alignItems: "center", justifyContent: "center", paddingHorizontal: 15, marginTop: 12, shadowColor: "#124331", shadowOpacity: 0.12, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  primaryText: { color: "#FFF", fontSize: 14, fontWeight: "700" },
  secondary: { borderColor: C.border, borderWidth: 1, borderRadius: 999, minHeight: 50, alignItems: "center", justifyContent: "center", marginTop: 10, paddingHorizontal: 13, backgroundColor: C.surface },
  secondaryText: { color: C.primary, fontWeight: "800", fontSize: 12 },
  success: { color: C.primary, fontWeight: "700", fontSize: 12, marginTop: 15 },
  error: { color: "#A12D2D", fontWeight: "700", fontSize: 12, marginTop: 15 },
});