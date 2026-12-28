import { useEffect, useRef, useState } from "react";
import { Text } from "./Typography";
import { ContentLoader } from "./ContentLoader";
import { useAudioPlayer } from "expo-audio";
import type { ReactNode } from "react";
import { AppState, Image, type ImageSourcePropType, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { apiRequest, authenticatedImageSource } from "./api";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type IncomingRequest = {
  id: string; title: string; skillCategory: string; description: string; status: "OPEN" | "CLOSED" | "CANCELLED" | "COMPLETED";
  location: string | null; pickupLocation?: string | null; destinationLocation?: string | null; tripDistanceKm?: string | number | null; deliveryMode: "ONSITE" | "REMOTE" | "EITHER";
  preferredStartAt: string | null; createdAt: string;
  imageAssets?: Array<{id:string;originalName:string;contentType:string;sizeBytes:number}>;
  imageUrls?: string[];
  seeker: { firstName: string; lastName: string; profilePhotoAssetId?: string | null; identityVerified: boolean; rating?: { overall: number; reviewCount: number; isRated: boolean } | null };
  distanceKm: number | null;
  alreadyResponded: boolean;
  responseDeadlineAt: string | null;
  requestActivity?: { overall: number; skill: number };
};

type IncomingIconName = "map-pin" | "shield-check" | "star" | "calendar-clock" | "images" | "monitor" | "x";

function IncomingIcon({ name, color = "#207E52", size = 18 }: { name: IncomingIconName; color?: string; size?: number }) {
  const stroke = Math.max(1.5, size * 0.095);
  if (name === "map-pin") return <View style={{ width: size, height: size, alignItems: "center", justifyContent: "flex-start" }}>
    <View style={{ width: size * 0.62, height: size * 0.62, borderWidth: stroke, borderColor: color, borderRadius: size, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: size * 0.18, height: size * 0.18, borderRadius: size, backgroundColor: color }} />
    </View>
    <View style={{ position: "absolute", top: size * 0.43, width: size * 0.34, height: size * 0.34, borderRightWidth: stroke, borderBottomWidth: stroke, borderColor: color, transform: [{ rotate: "45deg" }], backgroundColor: "#F1F5F2" }} />
  </View>;
  if (name === "shield-check") return <View style={{ width: size * 0.82, height: size, borderWidth: stroke, borderColor: color, borderTopLeftRadius: size * 0.18, borderTopRightRadius: size * 0.18, borderBottomLeftRadius: size * 0.42, borderBottomRightRadius: size * 0.42, alignItems: "center", justifyContent: "center" }}>
    <View style={{ width: size * 0.34, height: size * 0.18, borderLeftWidth: stroke, borderBottomWidth: stroke, borderColor: color, transform: [{ rotate: "-45deg" }], marginTop: -size * 0.06 }} />
  </View>;
  if (name === "star") return <Text style={{ color, fontSize: size * 1.05, lineHeight: size * 1.15 }}>☆</Text>;
  if (name === "calendar-clock") return <View style={{ width: size, height: size * 0.88, borderWidth: stroke, borderColor: color, borderRadius: size * 0.12 }}>
    <View style={{ height: stroke, backgroundColor: color, marginTop: size * 0.25 }} />
    <View style={{ position: "absolute", top: -size * 0.12, left: size * 0.2, width: stroke, height: size * 0.25, backgroundColor: color }} />
    <View style={{ position: "absolute", top: -size * 0.12, right: size * 0.2, width: stroke, height: size * 0.25, backgroundColor: color }} />
    <View style={{ position: "absolute", top: size * 0.39, left: size * 0.38, width: size * 0.34, height: size * 0.34, borderWidth: stroke, borderColor: color, borderRadius: size, backgroundColor: "#F1F5F2" }} />
    <View style={{ position: "absolute", top: size * 0.45, left: size * 0.54, width: stroke, height: size * 0.13, backgroundColor: color }} />
  </View>;
  if (name === "images") return <View style={{ width: size, height: size * 0.8 }}>
    <View style={{ position: "absolute", top: 0, left: size * 0.2, width: size * 0.72, height: size * 0.62, borderWidth: stroke, borderColor: color, borderRadius: size * 0.1 }} />
    <View style={{ position: "absolute", bottom: 0, left: 0, width: size * 0.72, height: size * 0.62, borderWidth: stroke, borderColor: color, borderRadius: size * 0.1, backgroundColor: "#F1F5F2" }} />
    <View style={{ position: "absolute", bottom: size * 0.12, left: size * 0.12, width: size * 0.16, height: size * 0.16, borderRadius: size, backgroundColor: color }} />
    <View style={{ position: "absolute", bottom: size * 0.12, right: size * 0.12, width: size * 0.32, height: size * 0.25, borderTopWidth: stroke, borderLeftWidth: stroke, borderColor: color, transform: [{ rotate: "45deg" }] }} />
  </View>;
  if (name === "monitor") return <View style={{ width: size, height: size * 0.82, alignItems: "center" }}>
    <View style={{ width: size, height: size * 0.6, borderWidth: stroke, borderColor: color, borderRadius: size * 0.1 }} />
    <View style={{ width: size * 0.08, height: size * 0.12, backgroundColor: color }} />
    <View style={{ width: size * 0.42, height: stroke, backgroundColor: color }} />
  </View>;
  return <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
    <View style={{ position: "absolute", width: size * 0.9, height: stroke, backgroundColor: color, transform: [{ rotate: "45deg" }] }} />
    <View style={{ position: "absolute", width: size * 0.9, height: stroke, backgroundColor: color, transform: [{ rotate: "-45deg" }] }} />
  </View>;
}

type Props = { platformHeader: ReactNode; requestId: string | null; onClose: () => void; onExpired: (requestId: string) => void; onUnavailable: (requestId: string) => void; onAccepted: (requestId: string) => Promise<void> | void };

export function IncomingRequestScreen({ platformHeader, requestId, onClose, onExpired, onUnavailable, onAccepted }: Props) {
  const insets = useSafeAreaInsets();
  const alertPlayer = useAudioPlayer(require("../assets/sounds/incoming_request.wav"));

  const [request, setRequest] = useState<IncomingRequest | null>(null);
  const [requestImageSources, setRequestImageSources] = useState<Array<{ assetId: string; source: ImageSourcePropType }>>([]);
  const [selectedRequestImageSource, setSelectedRequestImageSource] = useState<ImageSourcePropType | null>(null);
  const requestImageSourceCacheRef = useRef(new Map<string, ImageSourcePropType>());
  const seekerAvatarSourceCacheRef = useRef(new Map<string, ImageSourcePropType>());
  const [seekerAvatarImageSource, setSeekerAvatarImageSource] = useState<ImageSourcePropType | null>(null);
  const [resolvedRequestId, setResolvedRequestId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState("");
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const countdownDurationRef = useRef(0);
  const [accepted, setAccepted] = useState(false);
  const acceptedRef = useRef(false);
  const actionInProgressRef = useRef(false);
  const expiredRequestIdRef = useRef<string | null>(null);
  const requestLoadedRef = useRef(false);

  useEffect(() => {
    if (!requestId) { acceptedRef.current = false; setAccepted(false); setRequest(null); setResolvedRequestId(null); setError(""); return; }
    let active = true;
    let pollInFlight = false;
    const load = async (showSpinner: boolean, statusOnly = false) => {
      if (actionInProgressRef.current || pollInFlight || acceptedRef.current) return;
      pollInFlight = true;
      if (showSpinner) setLoading(true);
      try {
        if (statusOnly && requestLoadedRef.current) {
          const status = await apiRequest<{ available: boolean }>(
            `/marketplace/incoming-requests/${requestId}/status`,
            {},
            true,
          );
          if (!active || actionInProgressRef.current) return;
          if (!status.available) {
            onUnavailable(requestId);
            return;
          }
          setError("");
          return;
        }
        const result = await apiRequest<{ items: IncomingRequest[] }>("/marketplace/incoming-requests", {}, true);
        if (!active || actionInProgressRef.current) return;
        const found = result.items.find((item) => item.id === requestId && item.status === "OPEN" && !item.alreadyResponded);
        if (!found) {
          // Cancellation, closure, withdrawal or any other terminal state ends
          // this incoming offer. Close it instead of presenting an error screen.
          onUnavailable(requestId);
          return;
        }
        const selfieAssetId = found.seeker.profilePhotoAssetId ?? null;
        if (selfieAssetId) {
          let avatarSource = seekerAvatarSourceCacheRef.current.get(selfieAssetId);
          if (!avatarSource) {
            try {
              avatarSource = await authenticatedImageSource(`/marketplace/media/${selfieAssetId}/content`);
              seekerAvatarSourceCacheRef.current.set(selfieAssetId, avatarSource);
            } catch {
              avatarSource = undefined;
            }
          }
          if (active) setSeekerAvatarImageSource(avatarSource ?? null);
        } else if (active) {
          setSeekerAvatarImageSource(null);
        }
        if (!active || actionInProgressRef.current) return;
        setRequest(found);
        requestLoadedRef.current = true;
        if (found.imageAssets?.length) {
          const sources = await Promise.all(found.imageAssets.map(async (asset) => {
            let source = requestImageSourceCacheRef.current.get(asset.id);
            if (!source) {
              try {
                source = await authenticatedImageSource(`/marketplace/media/${asset.id}/content`);
                requestImageSourceCacheRef.current.set(asset.id, source);
              } catch {
                source = undefined;
              }
            }
            return source ? { assetId: asset.id, source } : null;
          }));
          if (!active || actionInProgressRef.current) return;
          setRequestImageSources(sources.filter((item): item is { assetId: string; source: ImageSourcePropType } => item !== null));
        } else {
          setRequestImageSources((found.imageUrls ?? []).map((uri, index) => ({ assetId: `legacy-${index}`, source: { uri } })));
        }
        if (!active || actionInProgressRef.current) return;
        setResolvedRequestId(requestId);
        setError("");
      } catch {
        if (!active || actionInProgressRef.current) return;
        // A failed network/API request does not prove that the offer is closed.
        // Keep the current offer visible (if already loaded) and let polling or
        // an explicit retry validate its status. Only a successful response
        // that no longer contains this OPEN offer calls onUnavailable above.
        setError("Connection problem. Your request is still being checked. Please check your connection or retry.");
        // Do not expose the full-screen incoming modal until the authenticated
        // request-details response has succeeded. If the first lookup fails,
        // the five-second poll retries the details lookup instead of only
        // checking status for a request whose details were never loaded.
        if (requestLoadedRef.current) setResolvedRequestId(requestId);
      } finally {
        pollInFlight = false;
        if (active && showSpinner) setLoading(false);
      }
    };
    requestLoadedRef.current = false;
    setRequest(null);
    setRequestImageSources([]);
    setSeekerAvatarImageSource(null);
    setSelectedRequestImageSource(null);
    setResolvedRequestId(null);
    setAction(null);
    setAccepted(false);
    acceptedRef.current = false;
    setError("");
    void load(true);
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!poll) poll = setInterval(() => { void load(false, true); }, 5000);
    };
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = null;
    };
    if (AppState.currentState === "active") startPolling();
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void load(false, true);
        startPolling();
      } else {
        stopPolling();
      }
    });
    return () => {
      active = false;
      stopPolling();
      appStateSubscription.remove();
    };
  }, [requestId, refreshTrigger]);

  useEffect(() => {
    if (!request?.responseDeadlineAt) { setSecondsRemaining(0); return; }
    let timer: ReturnType<typeof setInterval> | null = null;
    const update = () => setSecondsRemaining(Math.max(0, Math.ceil((new Date(request.responseDeadlineAt!).getTime() - Date.now()) / 1000)));
    const start = () => {
      update();
      if (!timer) timer = setInterval(update, 1000);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    countdownDurationRef.current = Math.max(1, Math.ceil((new Date(request.responseDeadlineAt).getTime() - Date.now()) / 1000));
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") start();
      else stop();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [request?.responseDeadlineAt]);

  const expired = Boolean(request?.responseDeadlineAt && new Date(request.responseDeadlineAt).getTime() <= Date.now());
  const hasRequest = Boolean(request);
  const seekerAvatarAssetKey = request?.seeker.profilePhotoAssetId ?? "seeker-profile-photo";

  // The ringtone belongs to the visible   // Preserve the previously working ringtone behavior. The incoming screen
  // starts playback as soon as its loading state begins and keeps looping while
  // the request remains active. Do not gate playback on audio status polling or
  // an asynchronous audio-mode transition.
  useEffect(() => {
    if (requestId && hasRequest && !action && !expired && !accepted) {
      alertPlayer.loop = true;
      alertPlayer.play();
    } else {
      alertPlayer.pause();
      void alertPlayer.seekTo(0);
    }
    return () => {
      alertPlayer.pause();
      void alertPlayer.seekTo(0);
    };
  }, [requestId, loading, hasRequest, action, expired, accepted, alertPlayer]);

  useEffect(() => {
    if (!requestId || !expired || acceptedRef.current || expiredRequestIdRef.current === requestId) return;
    expiredRequestIdRef.current = requestId;
    onExpired(requestId);
  }, [requestId, expired, onExpired]);

  useEffect(() => {
    if (!requestId) expiredRequestIdRef.current = null;
  }, [requestId]);

  const respond = async (choice: "accept" | "decline") => {
    if (!requestId || action || expired) return;
    actionInProgressRef.current = true;
    setAction(choice); setError("");
    let acceptanceSubmitted = false;
    try {
      if (choice === "accept") {
        await apiRequest("/marketplace/requests/" + requestId + "/accept", { method: "POST" }, true);
        acceptanceSubmitted = true;
        acceptedRef.current = true;
        setAccepted(true);
        await onAccepted(requestId);
      } else {
        await apiRequest("/marketplace/requests/" + requestId + "/decline", { method: "POST" }, true);
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your response could not be submitted. Please try again.");
      if (!acceptanceSubmitted) setRefreshTrigger((value) => value + 1);
    } finally {
      actionInProgressRef.current = false;
      setAction(null);
    }
  };

  const retryAcceptedNavigation = async () => {
    if (!requestId || action) return;
    setAction("accept");
    setError("");
    try {
      await onAccepted(requestId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your accepted request is still loading. Please retry.");
    } finally {
      setAction(null);
    }
  };

  const timerProgress = countdownDurationRef.current > 0
    ? Math.max(0, Math.min(1, secondsRemaining / countdownDurationRef.current))
    : 0;
  const activeTimerSegments = Math.ceil(timerProgress * 12);
  const seekerFullName = [request?.seeker.firstName, request?.seeker.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");

  return <>
    <Modal visible={Boolean(requestId && resolvedRequestId === requestId)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { if (!accepted) onClose(); }} statusBarTranslucent>
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {platformHeader}
          <View style={styles.topBar}>
            <View style={styles.topBarCopy}>
              <Text style={styles.newMatchBadge}>NEW MATCH</Text>
              <Text style={styles.headerTitle}>Incoming request</Text>
              <Text style={styles.subheading}>A service opportunity is waiting for your response.</Text>
            </View>
            {request?.responseDeadlineAt ? (
              <View style={styles.timerBlock} accessibilityLabel={expired ? "Response time expired" : `Response time remaining ${Math.floor(secondsRemaining / 60)} minutes ${secondsRemaining % 60} seconds`} accessibilityLiveRegion="none">
                <View style={styles.timerRing}>
                  {Array.from({ length: 12 }, (_, index) => (
                    <View key={index} style={[styles.timerSegmentTrack, { transform: [{ rotate: String(index * 30) + "deg" }] }]}>
                      <View style={[styles.timerSegment, { backgroundColor: index < activeTimerSegments ? (secondsRemaining <= 10 ? "#C43D3D" : "#207E52") : "#E4EAE6" }]} />
                    </View>
                  ))}
                  <View style={styles.timerCenter}>
                    <Text style={[styles.timerValue, secondsRemaining <= 10 && styles.timerUrgent]}>
                      {Math.floor(secondsRemaining / 60)}:{String(secondsRemaining % 60).padStart(2, "0")}
                    </Text>
                  </View>
                </View>
                <Text style={styles.timerCaption}>{expired ? "TIME EXPIRED" : "RESPONSE TIME"}</Text>
              </View>
            ) : null}
          </View>

          {loading && !request ? <ContentLoader variant="section" rows={4} /> : null}

          {request ? <>
            <View style={styles.jobSection}>
              <View style={styles.matchLabel}>
                <View style={styles.matchBadge}><View style={styles.matchDot} /><Text style={styles.matchText}>SKILL MATCH</Text></View>
              </View>
              <Text style={styles.category}>{request.skillCategory}</Text>
              <Text style={styles.matchDescription}>This request matches your registered skill.</Text>
              <View style={styles.serviceDetailsBlock}>
                <Text style={styles.sectionLabel}>SERVICE ARRANGEMENT</Text>
                <View style={styles.detailRow}><IncomingIcon name={request.deliveryMode === "REMOTE" ? "monitor" : "map-pin"} size={17} color="#207E52" /><Text style={styles.detailText}>{request.deliveryMode === "ONSITE" ? "On-site" : request.deliveryMode === "REMOTE" ? "Remote" : "On-site or remote"}</Text></View>
                {request.preferredStartAt ? <View style={styles.detailRow}><IncomingIcon name="calendar-clock" size={17} color="#207E52" /><Text style={styles.detailText}>{new Date(request.preferredStartAt).toLocaleString("en-ZA", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</Text></View> : null}
              </View>
              {request.description?.trim() ? (
                <View style={styles.descriptionBlock}>
                  <Text style={styles.sectionLabel}>{request.skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving" ? "DRIVER SPECIAL NOTE" : "WHAT NEEDS TO BE DONE"}</Text>
                  <Text style={styles.description}>{request.description}</Text>
                </View>
              ) : null}
            </View>

            {requestImageSources.length > 0 ? (
              <View style={styles.section}>
                <View style={styles.sectionHeadingRow}>
                  <View style={styles.inlineIconLabel}><IncomingIcon name="images" size={17} /><Text style={styles.sectionTitle}>Request photos</Text></View>
                  <Text style={styles.sectionMeta}>{requestImageSources.length} {requestImageSources.length === 1 ? "photo" : "photos"}</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoStrip}>
                  {requestImageSources.map(({ assetId, source }, index) => (
                    <Pressable key={assetId} accessibilityRole="button" accessibilityLabel={"View work photo " + (index + 1) + " full screen"} onPress={() => setSelectedRequestImageSource(source)} style={styles.photoPressable}>
                      <Image source={source} style={styles.workPhoto} resizeMode="cover" fadeDuration={0} />
                    </Pressable>
                  ))}
                </ScrollView>
                <Text style={styles.photoHint}>View photos · Full-screen gallery</Text>
              </View>
            ) : null}

            <View style={styles.seekerSection}>
              <Text style={styles.sectionLabel}>CUSTOMER DETAILS</Text>
              {request.requestActivity ? (
                <View style={styles.requestActivity}>
                  <View style={styles.requestActivityItem}>
                    <Text style={styles.requestActivityValue}>{request.requestActivity.overall.toLocaleString("en-ZA")}</Text>
                    <Text style={styles.requestActivityLabel}>REQUESTS OVERALL</Text>
                  </View>
                  <View style={styles.requestActivityDivider} />
                  <View style={styles.requestActivityItem}>
                    <Text style={styles.requestActivityValue}>{request.requestActivity.skill.toLocaleString("en-ZA")}</Text>
                    <Text style={styles.requestActivityLabel}>{request.skillCategory.toUpperCase()} REQUESTS</Text>
                  </View>
                </View>
              ) : null}
              {seekerAvatarImageSource ? (
                <Image key={seekerAvatarAssetKey ?? "seeker-profile-photo"} source={seekerAvatarImageSource} style={styles.seekerAvatar} resizeMode="cover" fadeDuration={0} accessibilityLabel="Customer verified profile photo" />
              ) : (
                <View style={styles.seekerAvatarFallback}>
                  <Text style={styles.seekerAvatarFallbackText}>{(request.seeker.firstName?.trim()?.[0] ?? "S").toUpperCase()}</Text>
                </View>
              )}
              <Text style={styles.seekerName}>{seekerFullName || "Customer"}</Text>
              {request.seeker.identityVerified ? (
                <View style={styles.verifiedRow}>
                  <IncomingIcon name="shield-check" size={15} />
                  <Text style={styles.verifiedText}>Identity verified</Text>
                </View>
              ) : <Text style={styles.unverifiedText}>Identity not verified</Text>}
              {request.seeker.rating?.isRated ? (
                <Text style={styles.ratingText}>
                  <IncomingIcon name="star" size={15} color="#D99A21" /> {request.seeker.rating.overall.toFixed(1)}
                  <Text style={styles.ratingMeta}>  ·  {request.seeker.rating.reviewCount} {request.seeker.rating.reviewCount === 1 ? "review" : "reviews"}</Text>
                </Text>
              ) : <Text style={styles.ratingMeta}>No Customer ratings yet</Text>}
            </View>

            {request.skillCategory.trim().toLocaleLowerCase() === "driving" ? (
              <View style={styles.section}>
                <View style={styles.locationHeadingRow}><Text style={styles.sectionTitle}>Trip details</Text></View>
                <View style={styles.tripRoute}>
                  <View style={styles.tripRouteMarkers}>
                    <View style={styles.tripRouteMarker}><IncomingIcon name="map-pin" size={19} color="#207E52" /></View>
                    <View style={styles.tripRouteConnector} />
                    <View style={styles.tripRouteMarker}><IncomingIcon name="map-pin" size={19} color="#C43D3D" /></View>
                  </View>
                  <View style={styles.tripRouteStops}>
                    <View style={styles.tripRouteStop}>
                      <Text style={styles.locationHint}>PICKUP</Text>
                      <Text style={styles.locationText}>{request.pickupLocation || "Pickup address unavailable"}</Text>
                    </View>
                    <View style={styles.tripRouteStop}>
                      <Text style={styles.locationHint}>DESTINATION</Text>
                      <Text style={styles.locationText}>{request.destinationLocation || request.location || "Destination unavailable"}</Text>
                    </View>
                  </View>
                  {request.distanceKm != null ? <View style={styles.distanceWrap}>
                    <Text style={styles.distanceValue}>{request.distanceKm < 0.1 ? "<0.1 km" : request.distanceKm.toFixed(1) + "km"}</Text>
                    <Text style={styles.distanceCaption}>away</Text>
                  </View> : null}
                </View>
                <View style={styles.tripDistance}>
                  <Text style={styles.locationHint}>GOOGLE MAPS TRIP DISTANCE</Text>
                  <Text style={styles.locationText}>{request.tripDistanceKm == null ? "Calculating route" : Number(request.tripDistanceKm).toFixed(2) + "km"}</Text>
                </View>
              </View>
            ) : request.location || request.distanceKm != null ? (
              <View style={styles.section}>
                <View style={styles.locationHeadingRow}><Text style={styles.sectionTitle}>Service site</Text><Text style={styles.sectionLabel}>LOCATION</Text></View>
                <View style={styles.locationRow}>
                  <View style={styles.locationIconWrap}><IncomingIcon name="map-pin" size={21} /></View>
                  <View style={styles.locationCopy}>
                    <Text style={styles.locationText}>{request.location || "Location details unavailable"}</Text>
                    <Text style={styles.locationHint}>Service area</Text>
                  </View>
                  {request.distanceKm != null ? (
                    <View style={styles.distanceWrap}>
                      <Text style={styles.distanceValue}>{request.distanceKm < 0.1 ? "<0.1 km" : request.distanceKm.toFixed(1) + "km"}</Text>
                      <Text style={styles.distanceCaption}>away</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}
          </> : null}

          {accepted ? (
            <View style={styles.acceptedState}>
              <ContentLoader variant="compact" rows={2} />
              <Text style={styles.acceptedText}>Request accepted. Your workspace is being prepared.</Text>
              {error ? <>
                <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Retry opening the accepted request workspace" accessibilityState={{ disabled: Boolean(action), busy: Boolean(action) }} onPress={() => void retryAcceptedNavigation()} disabled={Boolean(action)} style={styles.retry}>
                  <Text style={styles.retryText}>{action ? "PLEASE WAIT…" : "RETRY"}</Text>
                </Pressable>
              </> : null}
            </View>
          ) : null}

          {error && !accepted ? (
            <View style={styles.errorArea}>
              <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Retry loading this incoming request" onPress={() => setRefreshTrigger((value) => value + 1)} style={styles.retry}>
                <Text style={styles.retryText}>RETRY</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.bottomSpace} />
        </ScrollView>

        {request && !accepted ? (
          <View style={[styles.actionFooter, { paddingBottom: Math.max(insets.bottom, 0) + 28 }]}>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel={action === "accept" ? "Accepting incoming request" : "Accept incoming request"} accessibilityHint="Accept this service request and open its workspace." accessibilityState={{ disabled: Boolean(action) || expired, busy: action === "accept" }} disabled={Boolean(action) || expired} onPress={() => void respond("accept")} style={[styles.accept, (Boolean(action) || expired) && styles.disabled]}><Text style={styles.acceptText}>{action === "accept" ? "ACCEPTING…" : "ACCEPT"}</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={action === "decline" ? "Declining incoming request" : "Decline incoming request"} accessibilityHint="Decline this service request." accessibilityState={{ disabled: Boolean(action) || expired, busy: action === "decline" }} disabled={Boolean(action) || expired} onPress={() => void respond("decline")} style={[styles.decline, (Boolean(action) || expired) && styles.disabled]}><Text style={styles.declineText}>{action === "decline" ? "DECLINING…" : "DECLINE"}</Text></Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>

    <Modal visible={selectedRequestImageSource !== null} transparent animationType="fade" onRequestClose={() => setSelectedRequestImageSource(null)} statusBarTranslucent>
      <View style={styles.imageViewer}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close full-screen image" onPress={() => setSelectedRequestImageSource(null)} style={styles.imageViewerClose}>
          <IncomingIcon name="x" color="#FFFFFF" size={20} />
        </Pressable>
        {selectedRequestImageSource ? <Image source={selectedRequestImageSource} style={styles.imageViewerImage} resizeMode="contain" /> : null}
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#FFFFFF" },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: "#E6ECE8" },
  topBarCopy: { flex: 1 },
  newMatchBadge: { alignSelf: "flex-start", color: "#207E52", backgroundColor: "#E9F7EF", fontSize: 11, fontWeight: "900", letterSpacing: 0.9, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  headerTitle: { color: "#17251E", fontSize: 21, lineHeight: 27, fontWeight: "900", letterSpacing: -0.35, marginTop: 6 },
  eyebrow: { color: "#207E52", fontSize: 11, fontWeight: "900", letterSpacing: 1.4 },
  subheading: { color: "#59645E", fontSize: 12, lineHeight: 18, marginTop: 4 },
  timerBlock: { alignItems: "center", minWidth: 76 },
  timerRing: { width: 62, height: 62, borderRadius: 31, alignItems: "center", justifyContent: "center" },
  timerSegmentTrack: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center" },
  timerSegment: { width: 5, height: 9, borderRadius: 3, marginTop: 2 },
  timerCenter: { width: 48, height: 48, borderRadius: 24, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  timerValue: { color: "#163D2D", fontSize: 14, fontWeight: "900", fontVariant: ["tabular-nums"] },
  timerUrgent: { color: "#C43D3D" },
  timerCaption: { color: "#59645E", fontSize: 11, fontWeight: "800", letterSpacing: 0.8, marginTop: 4 },
  jobSection: { paddingTop: 20, paddingBottom: 18 },
  matchLabel: { flexDirection: "row", alignItems: "center", marginBottom: 9 },
  matchBadge: { flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: "#E9F7EF", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 5 },
  matchDescription: { color: "#59645E", fontSize: 11, lineHeight: 16, marginTop: 5 },
  requestActivity: { flexDirection: "row", alignItems: "center", backgroundColor: "#F5F8F6", borderWidth: 1, borderColor: "#E6ECE8", marginTop: 15, paddingVertical: 12, paddingHorizontal: 14 },
  requestActivityItem: { flex: 1, gap: 4 },
  requestActivityValue: { color: "#17251E", fontSize: 22, lineHeight: 27, fontWeight: "900", fontVariant: ["tabular-nums"] },
  requestActivityLabel: { color: "#78867E", fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },
  requestActivityDivider: { width: 1, height: 38, backgroundColor: "#DCE5DF", marginHorizontal: 12 },
  matchDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#16804E" },
  matchText: { color: "#207E52", fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  category: { color: "#17251E", fontSize: 27, lineHeight: 33, fontWeight: "900", letterSpacing: -0.5 },
  serviceDetailsBlock: { borderTopWidth: 1, borderTopColor: "#E6ECE8", marginTop: 15, paddingTop: 13, gap: 10 },
  detailRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  detailText: { color: "#263D30", fontSize: 13, fontWeight: "700" },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#F1F5F2", borderRadius: 7, paddingHorizontal: 10, paddingVertical: 7 },
  inlineIconLabel: { flexDirection: "row", alignItems: "center", gap: 8 },
  chipText: { color: "#45584D", fontSize: 11, fontWeight: "700" },
  descriptionBlock: { borderTopWidth: 1, borderTopColor: "#E6ECE8", marginTop: 17, paddingTop: 14 },
  sectionLabel: { color: "#78867E", fontSize: 11, fontWeight: "900", letterSpacing: 1.1 },
  description: { color: "#34483C", fontSize: 14, lineHeight: 21, marginTop: 8 },
  section: { borderTopWidth: 1, borderTopColor: "#E6ECE8", paddingVertical: 16 },
  sectionHeadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionTitle: { color: "#17251E", fontSize: 15, fontWeight: "800" },
  sectionMeta: { color: "#78867E", fontSize: 11, fontWeight: "600" },
  photoStrip: { gap: 9, paddingTop: 11 },
  photoPressable: { borderRadius: 8, overflow: "hidden" },
  workPhoto: { width: 104, height: 104, backgroundColor: "#EEF2EF" },
  photoHint: { color: "#78867E", fontSize: 11, marginTop: 7 },
  seekerSection: { borderTopWidth: 1, borderTopColor: "#E6ECE8", paddingVertical: 19, alignItems: "center" },
  seekerAvatar: { width: 82, height: 82, borderRadius: 41, backgroundColor: "#EAF0EC", marginTop: 13, borderWidth: 2, borderColor: "#E6ECE8" },
  seekerAvatarFallback: { width: 82, height: 82, borderRadius: 41, backgroundColor: "#E8F4ED", alignItems: "center", justifyContent: "center", marginTop: 13 },
  seekerAvatarFallbackText: { color: "#207E52", fontSize: 28, fontWeight: "900" },
  seekerName: { color: "#17251E", fontSize: 17, fontWeight: "900", textAlign: "center", marginTop: 10 },
  verifiedRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 4 },
  verifiedCheck: { color: "#207E52", fontSize: 13, fontWeight: "900" },
  verifiedText: { color: "#207E52", fontSize: 11, fontWeight: "700" },
  unverifiedText: { color: "#A33B35", fontSize: 11, marginTop: 4 },
  ratingText: { color: "#263D30", fontSize: 13, fontWeight: "800", marginTop: 6 },
  ratingStar: { color: "#D99A21", fontSize: 15 },
  ratingMeta: { color: "#78867E", fontSize: 11, fontWeight: "500", marginTop: 6 },
  locationHeadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 },
  locationIconWrap: { width: 38, height: 38, borderRadius: 8, backgroundColor: "#F1F5F2", alignItems: "center", justifyContent: "center" },
  tripRoute: { flexDirection: "row", alignItems: "stretch", gap: 10, marginTop: 13 },
  tripRouteMarkers: { width: 24, alignItems: "center", paddingTop: 2, paddingBottom: 2 },
  tripRouteMarker: { width: 22, height: 24, alignItems: "center", justifyContent: "center" },
  tripRouteConnector: { width: 2, flex: 1, minHeight: 20, backgroundColor: "#B8C9BE", marginVertical: 2 },
  tripRouteStops: { flex: 1, justifyContent: "space-between", gap: 17 },
  tripRouteStop: { flexShrink: 1 },
  tripDistance: { borderTopWidth: 1, borderTopColor: "#E6ECE8", marginTop: 13, paddingTop: 10 },
  locationIcon: { color: "#207E52", fontSize: 23, fontWeight: "700" },
  locationCopy: { flex: 1 },
  locationText: { color: "#263D30", fontSize: 13, lineHeight: 19, fontWeight: "700" },
  locationHint: { color: "#78867E", fontSize: 11, marginTop: 3 },
  distanceWrap: { alignItems: "flex-end", marginLeft: 5 },
  distanceValue: { color: "#17251E", fontSize: 16, fontWeight: "900" },
  distanceCaption: { color: "#78867E", fontSize: 11, fontWeight: "800", letterSpacing: 0.7, marginTop: 3 },
  acceptedState: { alignItems: "center", gap: 12, marginTop: 20, padding: 18, backgroundColor: "#F1F7F3", borderRadius: 12 },
  acceptedText: { color: "#207E52", fontSize: 13, fontWeight: "800", textAlign: "center", lineHeight: 20 },
  actionFooter: { borderTopWidth: 1, borderTopColor: "#E6ECE8", backgroundColor: "#FFFFFF", paddingHorizontal: 16, paddingTop: 11 },
  footerTitle: { color: "#17251E", fontSize: 15, lineHeight: 20, fontWeight: "900", textAlign: "center", marginBottom: 4 },
  acceptanceNote: { color: "#78867E", fontSize: 11, lineHeight: 15, textAlign: "center", marginBottom: 10 },
  actions: { flexDirection: "row", gap: 10 },
  accept: { flex: 1, height: 54, borderRadius: 27, backgroundColor: "#207E52", alignItems: "center", justifyContent: "center" },
  acceptText: { color: "#FFFFFF", fontSize: 13, fontWeight: "900", letterSpacing: 0.5 },
  decline: { flex: 1, height: 54, borderRadius: 27, borderWidth: 1, borderColor: "#C43D3D", alignItems: "center", justifyContent: "center", backgroundColor: "#C43D3D" },
  declineText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900", letterSpacing: 0.5 },
  disabled: { opacity: 0.45 },
  errorArea: { alignItems: "center", marginTop: 14 },
  error: { color: "#B42318", fontSize: 12, lineHeight: 18, textAlign: "center" },
  retry: { minHeight: 48, paddingHorizontal: 24, paddingVertical: 10, marginTop: 8, alignItems: "center", justifyContent: "center", borderRadius: 999, borderWidth: 1, borderColor: "#207E52" },
  retryText: { color: "#207E52", fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  emptyState: { alignItems: "center", paddingVertical: 40 },
  emptyTitle: { color: "#17251E", fontSize: 18, fontWeight: "900" },
  emptyDescription: { color: "#59645E", fontSize: 13, lineHeight: 20, textAlign: "center", marginTop: 8 },
  closeButton: { marginTop: 18, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 999, backgroundColor: "#207E52" },
  closeButtonText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900" },
  bottomSpace: { height: 12 },
  imageViewer: { flex: 1, backgroundColor: "rgba(0,0,0,0.96)", alignItems: "center", justifyContent: "center" },
  imageViewerImage: { width: "100%", height: "100%" },
  imageViewerClose: { position: "absolute", top: 24, right: 18, zIndex: 2, width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF24", alignItems: "center", justifyContent: "center" },

});