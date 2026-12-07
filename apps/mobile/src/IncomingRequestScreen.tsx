import { useEffect, useMemo, useRef, useState } from "react";
import { ContentLoader } from "./ContentLoader";
import { useAudioPlayer } from "expo-audio";
import type { ReactNode } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { apiRequest } from "./api";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type IncomingRequest = {
  id: string; title: string; skillCategory: string; description: string; status: "OPEN" | "CLOSED" | "CANCELLED" | "COMPLETED";
  location: string | null; deliveryMode: "ONSITE" | "REMOTE" | "EITHER";
  preferredStartAt: string | null; createdAt: string;
  imageAssets?: Array<{id:string;originalName:string;contentType:string;sizeBytes:number}>;
  imageUrls?: string[];
  seeker: { firstName: string; lastName: string; profilePhotoUrl?: string | null; identityVerified: boolean };
  distanceKm: number | null;
  alreadyResponded: boolean;
  responseDeadlineAt: string | null;
};
type Props = { platformHeader: ReactNode; requestId: string | null; onClose: () => void; onExpired: (requestId: string) => void; onAccepted: (requestId: string) => Promise<void> | void };

export function IncomingRequestScreen({ platformHeader, requestId, onClose, onExpired, onAccepted }: Props) {
  const insets = useSafeAreaInsets();
  const alertPlayer = useAudioPlayer(require("../assets/sounds/incoming_request.wav"));

  const [request, setRequest] = useState<IncomingRequest | null>(null);
  const [requestImageUrls, setRequestImageUrls] = useState<string[]>([]);
  const [selectedRequestImageUrl, setSelectedRequestImageUrl] = useState<string | null>(null);
  const requestImageUrlCacheRef = useRef(new Map<string, string>());
  const seekerAvatarUrlCacheRef = useRef(new Map<string, string>());
  const [resolvedRequestId, setResolvedRequestId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState("");
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [accepted, setAccepted] = useState(false);
  const acceptedRef = useRef(false);
  const actionInProgressRef = useRef(false);
  const pollInFlightRef = useRef(false);
  const expiredRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!requestId) { acceptedRef.current = false; setAccepted(false); setRequest(null); setResolvedRequestId(null); setError(""); return; }
    let active = true;
    const load = async (showSpinner: boolean) => {
      if (actionInProgressRef.current || pollInFlightRef.current || acceptedRef.current) return;
      pollInFlightRef.current = true;
      if (showSpinner) setLoading(true);
      try {
        const result = await apiRequest<{ items: IncomingRequest[] }>("/marketplace/incoming-requests", {}, true);
        if (!active || actionInProgressRef.current) return;
        const found = result.items.find((item) => item.id === requestId && item.status === "OPEN" && !item.alreadyResponded);
        if (found?.seeker.profilePhotoUrl) {
          // The API returns a newly signed preview URL on each five-second poll.
          // Keep the first valid URL for this request so the avatar does not reload
          // while the incoming-request screen refreshes its other details.
          if (!seekerAvatarUrlCacheRef.current.has(found.id)) {
            seekerAvatarUrlCacheRef.current.set(found.id, found.seeker.profilePhotoUrl);
          }
        }
        const stableFound = found
          ? {
              ...found,
              seeker: {
                ...found.seeker,
                profilePhotoUrl: seekerAvatarUrlCacheRef.current.get(found.id) ?? found.seeker.profilePhotoUrl ?? null,
              },
            }
          : null;
        setRequest(stableFound);
        if (found?.imageAssets?.length) {
          const urls = await Promise.all(found.imageAssets.map(async (asset) => {
            const cached = requestImageUrlCacheRef.current.get(asset.id);
            if (cached) return cached;
            try {
              const image = await apiRequest<{url:string}>(`/marketplace/media/${asset.id}/url`, {}, true);
              requestImageUrlCacheRef.current.set(asset.id, image.url);
              return image.url;
            } catch { return null; }
          }));
          if (active) setRequestImageUrls(urls.filter((url): url is string => Boolean(url)));
        } else {
          setRequestImageUrls(found?.imageUrls ?? []);
        }
        setResolvedRequestId(requestId);
        setError(found ? "" : "This request is no longer available. AnySkill has refreshed your incoming requests.");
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
    setRequestImageUrls([]);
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
  const seekerAvatarUri = request?.seeker.profilePhotoUrl ?? null;
  const seekerAvatarAssetKey = seekerAvatarUri
    ? (seekerAvatarUri.split(/[?#]/, 1)[0] ?? "").replace(/\/s--[^/]+--\//g, "")
    : null;
  const seekerAvatarImageSource = useMemo(
    () => (seekerAvatarUri ? { uri: seekerAvatarUri } : null),
    [seekerAvatarUri],
  );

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

  return <>
    <Modal visible={Boolean(requestId && resolvedRequestId === requestId)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { if (!accepted) onClose(); }} statusBarTranslucent>
    <ScrollView contentContainerStyle={[styles.screen, { paddingTop: insets.top + 12 }]}>
      {platformHeader}
      <Text style={styles.eyebrow}>ANYSKILL • INCOMING REQUEST</Text>
      <View style={styles.pulse}><Text style={styles.pulseIcon}>✦</Text></View>
      <Text style={styles.heading}>A service request is waiting</Text>
      <Text style={styles.subheading}>A Skill Seeker needs a Provider with your skills.</Text>
      {loading && !request ? <ContentLoader variant="section" rows={4} /> : null}
      {request && <>
        <View style={styles.card}>
          <Text style={styles.category}>{request.skillCategory.toUpperCase()}</Text>
          <Text style={styles.title}>{request.title}</Text>
          <Text style={styles.description}>{request.description}</Text>
          {requestImageUrls.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 9, paddingTop: 13 }}>
            {requestImageUrls.map((url, index) => <Pressable key={url + index} accessibilityRole="button" accessibilityLabel={`View request image ${index + 1} full screen`} onPress={() => setSelectedRequestImageUrl(url)} style={{ borderRadius: 11, overflow: "hidden" }}>
              <Image source={{ uri: url }} style={{ width: 112, height: 96, backgroundColor: "#EAF0EC" }} resizeMode="cover" />
            </Pressable>)}
          </ScrollView> : null}
          <View style={styles.rule} />
          <View style={styles.seekerRow}>
            {seekerAvatarImageSource
              ? <Image key={seekerAvatarAssetKey ?? "seeker-profile-photo"} source={seekerAvatarImageSource} style={styles.seekerAvatar} resizeMode="cover" fadeDuration={0} accessibilityLabel="Seeker profile photo" />
              : <View style={styles.seekerAvatarFallback}><Text style={styles.seekerAvatarFallbackText}>{(request.seeker.firstName?.trim()?.[0] ?? "S").toUpperCase()}</Text></View>}
            <Text style={styles.meta}>FROM  {request.seeker.firstName || "Skill Seeker"} {request.seeker.lastName || ""}</Text>
          </View>
          <Text style={styles.meta}>TYPE  {request.deliveryMode}</Text>
          {request.location ? <Text style={styles.meta}>LOCATION  {request.location}</Text> : null}
          {request.distanceKm != null ? <Text style={styles.meta}>DISTANCE  {request.distanceKm} km</Text> : null}
          {request.preferredStartAt ? <Text style={styles.meta}>PREFERRED TIME  {new Date(request.preferredStartAt).toLocaleString()}</Text> : null}
          {request.responseDeadlineAt ? <Text accessibilityLiveRegion="polite" style={[styles.countdown, expired && styles.expired]}>{expired ? "RESPONSE WINDOW EXPIRED" : `RESPOND WITHIN  ${Math.floor(secondsRemaining / 60)}:${String(secondsRemaining % 60).padStart(2, "0")}`}</Text> : null}
        </View>
        {accepted ? <View style={styles.acceptedState}>
          <ContentLoader variant="compact" rows={2} />
          <Text style={styles.acceptedText}>Request accepted. Your workspace is being prepared.</Text>
          {error ? <>
            <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
            <Pressable accessibilityRole="button" onPress={() => void retryAcceptedNavigation()} disabled={Boolean(action)} style={styles.retry}>
              <Text style={styles.retryText}>{action ? "PLEASE WAIT…" : "RETRY"}</Text>
            </Pressable>
          </> : null}
        </View> : <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={Boolean(action) || expired} onPress={() => void respond("accept")} style={[styles.accept, (Boolean(action) || expired) && styles.disabled]}>
            <Text style={styles.acceptText}>{action === "accept" ? "ACCEPTING…" : "ACCEPT REQUEST"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={Boolean(action) || expired} onPress={() => void respond("decline")} style={[styles.decline, (Boolean(action) || expired) && styles.disabled]}>
            <Text style={styles.declineText}>{action === "decline" ? "DECLINING…" : "DECLINE"}</Text>
          </Pressable>
        </View>}
      </>}
      {!loading && !request && <Pressable onPress={onClose} style={styles.decline}><Text style={styles.declineText}>CLOSE</Text></Pressable>}
      {error && !accepted ? <View style={styles.errorArea}><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={() => setRefreshTrigger((value) => value + 1)} style={styles.retry}><Text style={styles.retryText}>RETRY</Text></Pressable></View> : null}
      <Text style={styles.footnote}>Only accept if you are available and able to provide this service.</Text>
    </ScrollView>
  </Modal>
  <Modal visible={selectedRequestImageUrl !== null} transparent animationType="fade" onRequestClose={() => setSelectedRequestImageUrl(null)} statusBarTranslucent>
    <View style={styles.imageViewer}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close full-screen image" onPress={() => setSelectedRequestImageUrl(null)} style={styles.imageViewerClose}>
        <Text style={styles.imageViewerCloseText}>×</Text>
      </Pressable>
      {selectedRequestImageUrl ? <Image source={{ uri: selectedRequestImageUrl }} style={styles.imageViewerImage} resizeMode="contain" /> : null}
    </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  screen:{flex:1,backgroundColor:"#123F32",paddingHorizontal:12,paddingTop:12,paddingBottom:34,justifyContent:"center"},
  imageViewer:{flex:1,backgroundColor:"rgba(0,0,0,0.96)",alignItems:"center",justifyContent:"center"},
  imageViewerImage:{width:"100%",height:"100%"},
  imageViewerClose:{position:"absolute",top:24,right:18,zIndex:2,width:44,height:44,borderRadius:22,backgroundColor:"#FFFFFF24",alignItems:"center",justifyContent:"center"},
  imageViewerCloseText:{color:"#FFFFFF",fontSize:32,lineHeight:36,fontWeight:"400"},
  eyebrow:{color:"#BFE8D0",fontSize:11,fontWeight:"900",letterSpacing:2,textAlign:"center"},
  pulse:{width:86,height:86,borderRadius:43,backgroundColor:"#FFFFFF1C",alignSelf:"center",alignItems:"center",justifyContent:"center",marginTop:28,marginBottom:24,borderWidth:1,borderColor:"#FFFFFF55"},
  pulseIcon:{color:"#FFFFFF",fontSize:40,fontWeight:"800"},
  heading:{color:"#FFFFFF",fontSize:29,lineHeight:35,fontWeight:"900",textAlign:"center"},
  subheading:{color:"#D6EADF",fontSize:14,lineHeight:21,textAlign:"center",marginTop:10,marginBottom:24},
  card:{backgroundColor:"#FFFFFF",borderRadius:22,padding:20},
  category:{color:"#176B55",fontSize:10,fontWeight:"900",letterSpacing:1.5},
  title:{color:"#15251E",fontSize:23,lineHeight:29,fontWeight:"900",marginTop:8},
  description:{color:"#53645B",fontSize:14,lineHeight:21,marginTop:10},
  rule:{height:1,backgroundColor:"#E1E8E3",marginVertical:16},
  meta:{color:"#526259",fontSize:11,fontWeight:"700",marginTop:7},
  seekerRow:{flexDirection:"row",alignItems:"center",gap:10,marginTop:10},
  seekerAvatar:{width:42,height:42,borderRadius:21,backgroundColor:"#EAF0EC"},
  seekerAvatarFallback:{width:42,height:42,borderRadius:21,backgroundColor:"#E8F4ED",alignItems:"center",justifyContent:"center"},
  seekerAvatarFallbackText:{color:"#176B55",fontSize:16,fontWeight:"900"},
  countdown:{color:"#176B55",fontSize:12,fontWeight:"900",letterSpacing:1,marginTop:18},
  expired:{color:"#A12D2D"},
  assessmentChoice:{backgroundColor:"#FFFFFF",borderRadius:18,padding:16,marginTop:14},
  choiceHeading:{color:"#176B55",fontSize:11,fontWeight:"900",letterSpacing:1},
  choiceDescription:{color:"#53645B",fontSize:12,lineHeight:18,marginTop:7},
  choiceOption:{flexDirection:"row",alignItems:"flex-start",gap:10,padding:12,borderWidth:1,borderColor:"#DCE7DF",borderRadius:12,marginTop:10},
  choiceOptionSelected:{borderColor:"#176B55",backgroundColor:"#F0F8F3"},
  radio:{width:18,height:18,borderRadius:9,borderWidth:2,borderColor:"#829087",marginTop:2},
  radioSelected:{borderColor:"#176B55",backgroundColor:"#176B55"},
  choiceCopy:{flex:1},
  choiceTitle:{color:"#15251E",fontSize:13,fontWeight:"900"},
  choiceHint:{color:"#66756D",fontSize:11,lineHeight:16,marginTop:4},
  feeLabel:{color:"#15251E",fontSize:12,fontWeight:"800",marginTop:14},
  feeInput:{borderWidth:1,borderColor:"#DCE7DF",borderRadius:10,minHeight:44,paddingHorizontal:12,color:"#15251E",marginTop:6},
  feeError:{color:"#B42318",fontSize:11,marginTop:5},
  acceptedState:{alignItems:"center",gap:12,marginTop:20,padding:18,backgroundColor:"#FFFFFF1A",borderRadius:16},

  acceptedText:{color:"#FFFFFF",fontSize:13,fontWeight:"800",textAlign:"center",lineHeight:20},

  actions:{gap:12,marginTop:20},
  accept:{minHeight:58,borderRadius:16,backgroundColor:"#65D69A",alignItems:"center",justifyContent:"center"},
  acceptText:{color:"#103B2B",fontSize:14,fontWeight:"900",letterSpacing:1},
  decline:{minHeight:54,borderRadius:16,borderWidth:1,borderColor:"#FFFFFF88",alignItems:"center",justifyContent:"center",marginTop:12},
  declineText:{color:"#FFFFFF",fontSize:13,fontWeight:"900",letterSpacing:1},
  disabled:{opacity:.5},
  errorArea:{alignItems:"center",marginTop:14},
  error:{color:"#FFD3D3",fontSize:12,lineHeight:18,textAlign:"center"},
  retry:{paddingHorizontal:24,paddingVertical:10,marginTop:8,borderRadius:12,borderWidth:1,borderColor:"#FFFFFF88"},
  retryText:{color:"#FFFFFF",fontSize:11,fontWeight:"900",letterSpacing:1},
  footnote:{color:"#BFD9CA",fontSize:11,lineHeight:17,textAlign:"center",marginTop:24}
});
