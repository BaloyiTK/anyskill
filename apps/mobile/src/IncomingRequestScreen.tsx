import { useEffect, useRef, useState } from "react";
import { ContentLoader } from "./ContentLoader";
import { useAudioPlayer } from "expo-audio";
import type { ReactNode } from "react";
import { Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "./api";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type IncomingRequest = {
  id: string;
  title: string;
  skillCategory: string;
  description: string;
  status: "OPEN" | "CLOSED" | "CANCELLED" | "COMPLETED";
  imageUrls: string[];
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  deliveryMode: "ONSITE" | "REMOTE" | "EITHER";
  preferredStartAt: string | null;
  createdAt: string;
  seeker: {
    firstName: string;
    lastName: string;
    profilePhotoUrl: string | null;
    identityVerified: boolean;
    rating: { overall: number; reviewCount: number; isRated: boolean };
  };
  distanceKm: number | null;
  alreadyResponded: boolean;
  responseDeadlineAt: string | null;
};
type Props = {
  platformHeader: ReactNode;
  requestId: string | null;
  onClose: () => void;
  onExpired: (requestId: string) => void;
  onAccepted: (requestId: string) => Promise<void> | void;
};

function getSkillProviderLabel(category: string) {
  const labels: Record<string, string> = {
    plumbing: "Plumber", cleaning: "Cleaner", electrical: "Electrician", carpentry: "Carpenter",
    painting: "Painter", gardening: "Gardener", tiling: "Tiler", roofing: "Roofer", driving: "Driver",
  };
  return labels[category.trim().toLocaleLowerCase("en-ZA")] ?? `${category} Provider`;
}

export function IncomingRequestScreen({ platformHeader, requestId, onClose, onExpired, onAccepted }: Props) {
  const insets = useSafeAreaInsets();
  const alertPlayer = useAudioPlayer(require("../assets/sounds/incoming_request.wav"));

  const [request, setRequest] = useState<IncomingRequest | null>(null);
  const [resolvedRequestId, setResolvedRequestId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState("");
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [accepted, setAccepted] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [photoFailedUrl, setPhotoFailedUrl] = useState<string | null>(null);
  const acceptedRef = useRef(false);
  const actionInProgressRef = useRef(false);
  const pollInFlightRef = useRef(false);
  const expiredRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!requestId) {
      acceptedRef.current = false;
      setAccepted(false);
      setRequest(null);
      setResolvedRequestId(null);
      setError("");
      setSelectedImage(null);
      return;
    }
    let active = true;
    const load = async (showSpinner: boolean) => {
      if (actionInProgressRef.current || pollInFlightRef.current || acceptedRef.current) return;
      pollInFlightRef.current = true;
      if (showSpinner) setLoading(true);
      try {
        const result = await apiRequest<{ items: IncomingRequest[] }>("/marketplace/incoming-requests", {}, true);
        if (!active || actionInProgressRef.current) return;
        const found = result.items.find((item) => item.id === requestId && item.status === "OPEN" && !item.alreadyResponded);
        setRequest((current) => {
          if (!found) return null;
          // Keep the current signed selfie URL stable between 5-second list polls.
          // Replace it only when there is no current URL or the current image failed.
          const currentPhoto = current?.id === found.id ? current.seeker.profilePhotoUrl : null;
          const keepCurrentPhoto = currentPhoto && photoFailedUrl !== currentPhoto;
          return keepCurrentPhoto
            ? { ...found, seeker: { ...found.seeker, profilePhotoUrl: currentPhoto } }
            : found;
        });
        setResolvedRequestId(requestId);
        setError(found ? "" : "This request is no longer open for a response. It may have expired, been cancelled, or been assigned to another Provider. Your incoming requests have been refreshed.");
      } catch (e) {
        if (!active || actionInProgressRef.current) return;
        setResolvedRequestId(requestId);
        setError(e instanceof Error ? e.message : "Could not refresh this request. Please try again.");
      } finally {
        pollInFlightRef.current = false;
        if (active && showSpinner) setLoading(false);
      }
    };
    setRequest(null);
    setResolvedRequestId(null);
    setAction(null);
    setAccepted(false);
    acceptedRef.current = false;
    setError("");
    void load(true);
    const poll = setInterval(() => { void load(false); }, 5000);
    return () => { active = false; clearInterval(poll); };
  }, [requestId, refreshTrigger]);

  useEffect(() => {
    if (!request?.responseDeadlineAt) { setSecondsRemaining(0); return; }
    const update = () => setSecondsRemaining(Math.max(0, Math.ceil((new Date(request.responseDeadlineAt!).getTime() - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [request?.responseDeadlineAt]);

  const expired = Boolean(request?.responseDeadlineAt && new Date(request.responseDeadlineAt).getTime() <= Date.now());
  const hasRequest = Boolean(request);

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
    setAction(choice);
    setError("");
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

  const viewSiteLocation = async () => {
    if (!request) return;
    const query = request.latitude != null && request.longitude != null
      ? `${request.latitude},${request.longitude}`
      : request.location;
    if (!query) return;
    const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
    try {
      await Linking.openURL(url);
    } catch {
      setError("Google Maps could not be opened. Please try again.");
    }
  };

  const seekerName = [request?.seeker.firstName, request?.seeker.lastName].filter(Boolean).join(" ") || "Skill Seeker";
  const providerSkillLabel = request ? getSkillProviderLabel(request.skillCategory) : "";

  return <>
    <Modal visible={Boolean(requestId && resolvedRequestId === requestId)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { if (!accepted) onClose(); }} statusBarTranslucent>
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.screen, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 18) + 24 }]} showsVerticalScrollIndicator={false}>
        {platformHeader}
        <View style={styles.pageHeading}>
          <View style={styles.headingCopy}>
            <Text style={styles.heading}>Incoming request</Text>
            <Text style={styles.subheading}>Review the request before deciding.</Text>
          </View>
          {request ? <View style={styles.newBadge}><Text style={styles.newBadgeText}>NEW</Text></View> : null}
        </View>

        {loading && !request ? <ContentLoader variant="section" rows={4} /> : null}

        {request ? <>
          <View style={styles.seekerCard}>
            {request.seeker.profilePhotoUrl && photoFailedUrl !== request.seeker.profilePhotoUrl ? (
              <Image key={request.seeker.profilePhotoUrl} source={{ uri: request.seeker.profilePhotoUrl }} style={styles.avatar} onError={() => setPhotoFailedUrl(request.seeker.profilePhotoUrl)} />
            ) : (
              <View style={[styles.avatar, styles.avatarFallback]}>
                <View style={styles.avatarHead} />
                <View style={styles.avatarBody} />
              </View>
            )}
            <Text style={styles.seekerName}>{seekerName}</Text>
            {request.seeker.rating?.isRated ? (
              <View style={styles.ratingRow}>
                <Text style={styles.star}>★</Text>
                <Text style={styles.ratingValue}>{request.seeker.rating.overall.toFixed(1)}</Text>
                <Text style={styles.reviewCount}>· {request.seeker.rating.reviewCount} {request.seeker.rating.reviewCount === 1 ? "review" : "reviews"}</Text>
              </View>
            ) : (
              <Text style={styles.newSeeker}>New Seeker · No reviews yet</Text>
            )}
            {request.seeker.identityVerified ? (
              <View style={styles.verifiedRow}>
                <Text style={styles.verifiedCheck}>✓</Text>
                <Text style={styles.verifiedText}>Identity verified</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.matchBanner}>
            <Text style={styles.matchCheck}>✓</Text>
            <View style={styles.matchCopy}>
              <Text style={styles.matchTitle}>Matches your {request.skillCategory} skill</Text>
              <Text style={styles.matchSubtitle}>This request matches one of your active skills.</Text>
            </View>
          </View>

          <View style={styles.requestCard}>
            <Text style={styles.sectionEyebrow}>SERVICE REQUEST</Text>
            <Text style={styles.requestIntro}>{seekerName} is looking for a {providerSkillLabel}</Text>
            <View style={styles.rule} />
            <Text style={styles.jobTitle}>{request.title}</Text>
            <Text style={styles.description}>{request.description}</Text>

            {request.imageUrls?.length ? (
              <View style={styles.photosSection}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionEyebrow}>ATTACHED PHOTOS</Text>
                  <Text style={styles.photoCount}>{request.imageUrls.length} {request.imageUrls.length === 1 ? "photo" : "photos"}</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoList}>
                  {request.imageUrls.map((url, index) => (
                    <Pressable key={url + index} accessibilityRole="button" accessibilityLabel={`View attached photo ${index + 1}`} onPress={() => setSelectedImage(url)} style={styles.photoPressable}>
                      <Image source={{ uri: url }} style={styles.requestPhoto} resizeMode="cover" />
                    </Pressable>
                  ))}
                </ScrollView>
                <Text style={styles.photoHint}>Tap a photo to view it in full screen</Text>
              </View>
            ) : null}

            {request.location || (request.latitude != null && request.longitude != null) ? (
              <View style={styles.locationSection}>
                <View style={styles.rule} />
                <Text style={styles.sectionEyebrow}>SITE LOCATION</Text>
                <View style={styles.locationRow}>
                  <View style={styles.locationIcon}><Text style={styles.locationPin}>⌖</Text></View>
                  <View style={styles.locationCopy}>
                    <Text style={styles.locationName}>{request.location || "Pinned site location"}</Text>
                    <Text style={styles.locationHint}>Location provided by Seeker</Text>
                  </View>
                  {request.distanceKm != null ? (
                    <View style={styles.distanceWrap}>
                      <Text style={styles.distanceValue}>{request.distanceKm.toFixed(1)} km</Text>
                      <Text style={styles.distanceLabel}>Away</Text>
                    </View>
                  ) : null}
                </View>
                <Pressable accessibilityRole="button" onPress={() => void viewSiteLocation()} style={styles.mapAction}>
                  <Text style={styles.mapActionIcon}>⌖</Text>
                  <Text style={styles.mapActionText}>View site location</Text>
                  <Text style={styles.mapActionArrow}>›</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {request.responseDeadlineAt ? (
            <View style={styles.deadlineCard}>
              <View style={styles.deadlineHeader}>
                <Text style={styles.deadlineLabel}>◷  Response deadline</Text>
                <Text accessibilityLiveRegion="polite" style={[styles.deadlineTime, expired && styles.expired]}>
                  {expired ? "Expired" : `${Math.floor(secondsRemaining / 60)}:${String(secondsRemaining % 60).padStart(2, "0")}`}
                </Text>
              </View>
            </View>
          ) : null}

          {accepted ? (
            <View style={styles.acceptedState}>
              <ContentLoader variant="compact" rows={2} />
              <Text style={styles.acceptedText}>Request accepted. Your workspace is being prepared.</Text>
              {error ? <>
                <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
                <Pressable accessibilityRole="button" onPress={() => void retryAcceptedNavigation()} disabled={Boolean(action)} style={styles.retry}>
                  <Text style={styles.retryText}>{action ? "PLEASE WAIT…" : "RETRY"}</Text>
                </Pressable>
              </> : null}
            </View>
          ) : (
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" disabled={Boolean(action) || expired} onPress={() => void respond("accept")} style={[styles.accept, (Boolean(action) || expired) && styles.disabled]}>
                <Text style={styles.acceptText}>{action === "accept" ? "ACCEPTING…" : "Accept request"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={Boolean(action) || expired} onPress={() => void respond("decline")} style={[styles.decline, (Boolean(action) || expired) && styles.disabled]}>
                <Text style={styles.declineText}>{action === "decline" ? "DECLINING…" : "Decline request"}</Text>
              </Pressable>
            </View>
          )}
          <Text style={styles.footnote}>Only accept if you are available and able to provide this service.</Text>
        </> : null}

        {!loading && !request ? <Pressable onPress={onClose} style={styles.closeButton}><Text style={styles.closeButtonText}>CLOSE</Text></Pressable> : null}
        {error && !accepted ? <View style={styles.errorArea}><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={() => setRefreshTrigger((value) => value + 1)} style={styles.retry}><Text style={styles.retryText}>RETRY</Text></Pressable></View> : null}
      </ScrollView>
    </Modal>

    <Modal visible={Boolean(selectedImage)} transparent animationType="fade" onRequestClose={() => setSelectedImage(null)} statusBarTranslucent>
      <View style={styles.imageViewer}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close photo viewer" onPress={() => setSelectedImage(null)} style={[styles.imageClose, { top: insets.top + 12 }]}>
          <Text style={styles.imageCloseText}>×</Text>
        </Pressable>
        {selectedImage ? <Image source={{ uri: selectedImage }} style={styles.fullImage} resizeMode="contain" /> : null}
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: "#F5F7F6" },
  screen: { flexGrow: 1, backgroundColor: "#F5F7F6", paddingHorizontal: 16, paddingTop: 12, paddingBottom: 30 },
  pageHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 22, marginBottom: 18 },
  headingCopy: { flex: 1 },
  heading: { color: "#172B23", fontSize: 27, lineHeight: 33, fontWeight: "900" },
  subheading: { color: "#69766F", fontSize: 13, lineHeight: 19, marginTop: 4 },
  newBadge: { backgroundColor: "#E5F3EA", paddingHorizontal: 11, paddingVertical: 7, borderRadius: 20, marginLeft: 10 },
  newBadgeText: { color: "#21865B", fontSize: 10, fontWeight: "900", letterSpacing: 0.7 },
  seekerCard: { backgroundColor: "#FFFFFF", borderRadius: 20, padding: 20, alignItems: "center", borderWidth: 1, borderColor: "#E8EDE9" },
  avatar: { width: 78, height: 78, borderRadius: 39, backgroundColor: "#DCE9E1" },
  avatarFallback: { alignItems: "center", justifyContent: "flex-end", overflow: "hidden", paddingTop: 16 },
  avatarHead: { width: 22, height: 22, borderRadius: 11, backgroundColor: "#8BA99A" },
  avatarBody: { width: 48, height: 25, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: "#8BA99A", marginTop: 5 },
  seekerName: { color: "#172B23", fontSize: 19, fontWeight: "900", marginTop: 10 },
  ratingRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 5 },
  star: { color: "#D99A24", fontSize: 17 },
  ratingValue: { color: "#172B23", fontSize: 13, fontWeight: "800" },
  reviewCount: { color: "#69766F", fontSize: 12 },
  newSeeker: { color: "#69766F", fontSize: 12, marginTop: 6 },
  verifiedRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 8 },
  verifiedCheck: { color: "#21865B", fontSize: 14, fontWeight: "900" },
  verifiedText: { color: "#21865B", fontSize: 12, fontWeight: "700" },
  matchBanner: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#E7F2EB", borderRadius: 13, padding: 13, marginTop: 12, marginBottom: 12 },
  matchCheck: { color: "#21865B", fontSize: 20, fontWeight: "900" },
  matchCopy: { flex: 1 },
  matchTitle: { color: "#1E6848", fontSize: 13, fontWeight: "800" },
  matchSubtitle: { color: "#547361", fontSize: 11, marginTop: 3 },
  requestCard: { backgroundColor: "#FFFFFF", borderRadius: 20, padding: 18, borderWidth: 1, borderColor: "#E8EDE9" },
  sectionEyebrow: { color: "#718078", fontSize: 10, fontWeight: "900", letterSpacing: 1.1 },
  requestIntro: { color: "#245C46", fontSize: 14, lineHeight: 21, fontWeight: "800", textAlign: "center", marginTop: 12 },
  rule: { height: 1, backgroundColor: "#E8EDE9", marginVertical: 15 },
  jobTitle: { color: "#172B23", fontSize: 23, lineHeight: 29, fontWeight: "900" },
  description: { color: "#59675F", fontSize: 13, lineHeight: 20, marginTop: 7 },
  photosSection: { marginTop: 20 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  photoCount: { color: "#718078", fontSize: 11, fontWeight: "600" },
  photoList: { gap: 10, paddingRight: 4 },
  photoPressable: { width: 190, height: 132, borderRadius: 12, overflow: "hidden", backgroundColor: "#E8EDE9" },
  requestPhoto: { width: "100%", height: "100%" },
  photoHint: { color: "#718078", fontSize: 10, marginTop: 7 },
  locationSection: { marginTop: 2 },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 },
  locationIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: "#EDF3EF", alignItems: "center", justifyContent: "center" },
  locationPin: { color: "#26734F", fontSize: 23, fontWeight: "800" },
  locationCopy: { flex: 1 },
  locationName: { color: "#172B23", fontSize: 13, fontWeight: "800" },
  locationHint: { color: "#718078", fontSize: 10, marginTop: 3 },
  distanceWrap: { alignItems: "flex-end" },
  distanceValue: { color: "#172B23", fontSize: 13, fontWeight: "800" },
  distanceLabel: { color: "#718078", fontSize: 10, marginTop: 2 },
  mapAction: { flexDirection: "row", alignItems: "center", backgroundColor: "#EDF3EF", borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12, marginTop: 13 },
  mapActionIcon: { color: "#26734F", fontSize: 19, marginRight: 9 },
  mapActionText: { color: "#245C46", fontSize: 12, fontWeight: "800", flex: 1 },
  mapActionArrow: { color: "#26734F", fontSize: 23, lineHeight: 24 },
  deadlineCard: { backgroundColor: "#E9F1EC", borderRadius: 16, padding: 15, marginTop: 12 },
  deadlineHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  deadlineLabel: { color: "#245C46", fontSize: 12, fontWeight: "800" },
  deadlineTime: { color: "#245C46", fontSize: 21, fontWeight: "900", fontVariant: ["tabular-nums"] },
  expired: { color: "#A12D2D" },
  acceptedState: { alignItems: "center", gap: 12, marginTop: 16, padding: 18, backgroundColor: "#245C46", borderRadius: 16 },
  acceptedText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", textAlign: "center", lineHeight: 20 },
  actions: { gap: 10, marginTop: 16 },
  accept: { minHeight: 56, borderRadius: 14, backgroundColor: "#21865B", alignItems: "center", justifyContent: "center" },
  acceptText: { color: "#FFFFFF", fontSize: 14, fontWeight: "900" },
  decline: { minHeight: 54, borderRadius: 14, borderWidth: 1.5, borderColor: "#D92D20", backgroundColor: "#FFF5F4", alignItems: "center", justifyContent: "center" },
  declineText: { color: "#C62828", fontSize: 13, fontWeight: "900" },
  disabled: { opacity: 0.5 },
  footnote: { color: "#718078", fontSize: 10, lineHeight: 16, textAlign: "center", marginTop: 14 },
  closeButton: { minHeight: 50, borderRadius: 12, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE5E0", alignItems: "center", justifyContent: "center" },
  closeButtonText: { color: "#526259", fontSize: 12, fontWeight: "900" },
  errorArea: { alignItems: "center", marginTop: 14 },
  error: { color: "#B42318", fontSize: 12, lineHeight: 18, textAlign: "center" },
  retry: { paddingHorizontal: 24, paddingVertical: 10, marginTop: 8, borderRadius: 12, borderWidth: 1, borderColor: "#B42318" },
  retryText: { color: "#B42318", fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  imageViewer: { flex: 1, backgroundColor: "#07110D", alignItems: "center", justifyContent: "center" },
  fullImage: { width: "100%", height: "100%" },
  imageClose: { position: "absolute", right: 18, zIndex: 2, width: 42, height: 42, borderRadius: 21, backgroundColor: "#FFFFFF24", alignItems: "center", justifyContent: "center" },
  imageCloseText: { color: "#FFFFFF", fontSize: 30, lineHeight: 34, fontWeight: "400" },
});
