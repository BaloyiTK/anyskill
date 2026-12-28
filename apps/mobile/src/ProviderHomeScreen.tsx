import { useCallback, useEffect, useRef, useState } from "react";
import { designSystem } from "./design-system";
import { Text } from "./Typography";
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { ContentLoader, SkeletonBlock } from "./ContentLoader";
import { apiRequest } from "./api";
import { getInitialProviderLocation, startProviderLocationUpdates, stopProviderLocationUpdates } from "./provider-location";

type ProviderProfile = {
  publicName: string;
  hourlyRate?: string | number | null;
  skillRates?: Array<{ category: string; hourlyRate: string | number | null; perKilometreRate?: string | number | null }>;
  assessmentFee: string | number;
  skillCategories: string[];
  serviceAreas: string[];
  deliveryModes: string[];
  isAvailable: boolean;
  maxTravelDistanceKm: number;
  ratings?: {
    overall: number;
    overallReviewCount: number;
    overallIsRated: boolean;
    skills: Array<{category:string;rating:number|null;reviewCount:number;displayRating:number;isRated:boolean}>;
  };
};

type ProviderSkillReview = { category: string; status: string; isPaused?: boolean };
type ProviderOnboarding = {
  skills?: Array<{ category: string; isPaused?: boolean }>;
  skillReviewStatuses?: ProviderSkillReview[];
};

type DailyEarnings = {
  date: string;
  currency: "ZAR";
  amount: number;
  completedJobs: number;
  earningsBasis: "COMPLETED_JOBS" | string;
};

type Props = { onManageProfile: () => void; verified: boolean; onContentLayout?: () => void };

function getSkillGlyph(category: string): string {
  const value = category.trim().toLocaleLowerCase("en-ZA");
  const icons: Array<[string[], string]> = [
    [["driving", "driver", "chauffeur", "e-hailing", "ride-hailing"], "\u{1F697}"],
    [["plumb", "pipe"], "🔧"],
    [["electric", "wiring"], "⚡"],
    [["clean", "housekeep"], "🧹"],
    [["garden", "landscap", "lawn"], "🌿"],
    [["paint", "decorat"], "🎨"],
    [["carpenter", "wood", "cabinet"], "🪚"],
    [["build", "mason", "brick", "construction", "plaster", "til"], "🧱"],
    [["hair", "barber", "beaut"], "✂️"],
    [["makeup", "make-up"], "💄"],
    [["photo", "video"], "📷"],
    [["cook", "cater", "chef", "baking"], "🍳"],
    [["tutor", "teach", "lesson"], "🎓"],
    [["computer", "it support", "software", "web", "tech"], "💻"],
    [["mechanic", "auto", "vehicle"], "🚗"],
    [["moving", "搬运"], "📦"],
    [["security", "guard"], "🛡️"],
    [["delivery", "courier"], "🚚"],
    [["massage", "wellness"], "💆"],
    [["sew", "tailor", "fashion"], "🧵"],
  ];
  return icons.find(([keywords]) => keywords.some((keyword) => value.includes(keyword)))?.[1] ?? "🧰";
}

const C = {
  navy: designSystem.colors.ink,
  ink: designSystem.colors.ink,
  muted: designSystem.colors.muted,
  primary: designSystem.colors.primary,
  blue: designSystem.colors.primary,
  green: designSystem.colors.accent,
  lime: designSystem.colors.accent,
  border: designSystem.colors.border,
  background: designSystem.colors.canvas,
  soft: designSystem.colors.soft,
  online: designSystem.colors.primary,
  onlineSoft: designSystem.colors.soft,
  offline: "#B42318",
  offlineSoft: "#FDECEC",
  danger: "#B42318",
};

export function ProviderHomeScreen({ onManageProfile, onContentLayout }: Props) {
  const [profile, setProfile] = useState<ProviderProfile | null>(null);
  const [hasPausedSkills, setHasPausedSkills] = useState(false);
  const [dailyEarnings, setDailyEarnings] = useState<DailyEarnings | null>(null);
  const [loading, setLoading] = useState(true);
  const [earningsLoading, setEarningsLoading] = useState(true);
  const [earningsUnavailable, setEarningsUnavailable] = useState(false);
  const [showEarningsDetails, setShowEarningsDetails] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const earningsRefreshInFlightRef = useRef(false);
  const availabilityMutationInProgressRef = useRef(false);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const refresh = useCallback(async () => {
    // Keep the dashboard mounted and interactive during focus/background refreshes.
    // Only show skeletons when there is no profile data to display yet.
    if (!profileRef.current) setLoading(true);
    setError("");
    try {
      const [providerProfile, onboarding] = await Promise.all([
        apiRequest<ProviderProfile | null>("/marketplace/provider-profile", {}, true),
        apiRequest<ProviderOnboarding>("/profile/onboarding", {}, true),
      ]);
      setHasPausedSkills((onboarding.skills ?? []).some((skill) => skill.isPaused === true));
      if (!providerProfile) {
        setProfile(null);
      } else {
        // The onboarding review records are the authoritative approval source.
        // Never display denormalized profile categories unless a matching skill
        // is explicitly approved and not paused.
        const approvedActiveCategories = providerProfile.skillCategories.filter((category) => {
          const normalizedCategory = category.trim().toLocaleLowerCase("en-ZA");
          const review = (onboarding.skillReviewStatuses ?? []).find(
            (skill) => skill.category.trim().toLocaleLowerCase("en-ZA") === normalizedCategory,
          );
          return review?.status === "APPROVED" && review.isPaused !== true;
        });
        setProfile({ ...providerProfile, skillCategories: approvedActiveCategories });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your Service Provider profile.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const refreshEarnings = useCallback(async () => {
    if (earningsRefreshInFlightRef.current) return;
    earningsRefreshInFlightRef.current = true;
    try {
      const earnings = await apiRequest<DailyEarnings>("/marketplace/provider-earnings/today", {}, true);
      setDailyEarnings(earnings);
      setEarningsUnavailable(false);
    } catch {
      // Keep the last successful total visible if a temporary network error occurs.
      setEarningsUnavailable(true);
    } finally {
      earningsRefreshInFlightRef.current = false;
      setEarningsLoading(false);
    }
  }, []);

  // Keep earnings current as completed jobs are recorded while the Provider dashboard is open.
  useEffect(() => {
    void refreshEarnings();
    let interval: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!interval) interval = setInterval(() => { void refreshEarnings(); }, 30_000);
    };
    const stopPolling = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };
    if (AppState.currentState === "active") startPolling();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refreshEarnings();
        startPolling();
      } else {
        stopPolling();
      }
    });
    return () => {
      stopPolling();
      subscription.remove();
    };
  }, [refreshEarnings]);

  // Resume OS-managed location updates for Providers who are already online.
  // If permission/service startup fails after an app restart, fail closed and
  // take the Provider offline rather than showing "online" without live GPS.
  useEffect(() => {
    if (!profile?.isAvailable) return;
    let active = true;
    void startProviderLocationUpdates().then(async () => {
      // If the Provider went offline while the native start operation was
      // queued, immediately stop the task after that start completes.
      if (!profileRef.current?.isAvailable) {
        try {
          await stopProviderLocationUpdates();
        } catch (stopError) {
          console.error("[AnySkill location] Could not stop tracking after availability changed", stopError);
        }
      }
    }).catch(async (startError) => {
      // A screen change must not leave a Provider falsely online if the
      // native tracking task failed to start after this component unmounted.
      const currentProfile = profileRef.current;
      if (!currentProfile?.isAvailable) return;
      console.error("[AnySkill location] Could not resume Provider tracking", startError);
      let offlineConfirmed = true;
      try {
        await apiRequest("/marketplace/provider-profile", {
          method: "POST",
          body: JSON.stringify({
            publicName: currentProfile.publicName,
            ...(currentProfile.hourlyRate == null ? {} : { hourlyRate: Number(currentProfile.hourlyRate) }),
            assessmentFee: Number(currentProfile.assessmentFee),
            skillCategories: currentProfile.skillCategories,
            serviceAreas: currentProfile.serviceAreas,
            deliveryModes: currentProfile.deliveryModes,
            isAvailable: false,
            maxTravelDistanceKm: currentProfile.maxTravelDistanceKm,
          }),
        }, true);
      } catch (offlineError) {
        offlineConfirmed = false;
        console.error("[AnySkill location] Could not confirm Provider offline status after tracking failed", offlineError);
      }
      if (active) {
        setProfile((current) => current ? { ...current, isAvailable: false } : current);
        setError(offlineConfirmed
          ? "Live location could not be resumed. You're now offline; check location access before going online again."
          : "Live location could not be resumed, and AnySkill could not confirm your offline status. Restore your connection before trying again.");
      }
    });
    return () => { active = false; };
  }, [profile?.isAvailable]);

  const setAvailability = async (next: boolean) => {
    if (!profile || saving || availabilityMutationInProgressRef.current) return;
    availabilityMutationInProgressRef.current = true;
    setSaving(true);
    setError("");
    try {
      // Capture a fresh, accurate fix before the API makes this Service Provider visible.
      const firstFix = next ? await getInitialProviderLocation() : null;
      const profilePayload = {
        publicName: profile.publicName,
        ...(profile.hourlyRate == null ? {} : { hourlyRate: Number(profile.hourlyRate) }),
        assessmentFee: Number(profile.assessmentFee),
        skillCategories: profile.skillCategories,
        serviceAreas: profile.serviceAreas,
        deliveryModes: profile.deliveryModes,
        isAvailable: next,
        maxTravelDistanceKm: profile.maxTravelDistanceKm,
        ...(firstFix ? {
          latitude: Number(firstFix.coords.latitude.toFixed(7)),
          longitude: Number(firstFix.coords.longitude.toFixed(7)),
          accuracyM: Number(firstFix.coords.accuracy!.toFixed(1)),
        } : {}),
      };
      const updated = await apiRequest<ProviderProfile>("/marketplace/provider-profile", {
        method: "POST",
        body: JSON.stringify(profilePayload),
      }, true);

      if (next) {
        try {
          await startProviderLocationUpdates();
        } catch (startError) {
          // A partially started native task must not continue collecting GPS
          // after the Provider's attempt to go online has failed.
          try {
            await stopProviderLocationUpdates();
          } catch (stopError) {
            console.error("[AnySkill location] Could not stop partially started tracking", stopError);
          }
          let offlineConfirmed = true;
          try {
            await apiRequest("/marketplace/provider-profile", {
              method: "POST",
              body: JSON.stringify({
                ...profilePayload,
                isAvailable: false,
                latitude: undefined,
                longitude: undefined,
                accuracyM: undefined,
              }),
            }, true);
          } catch (rollbackError) {
            offlineConfirmed = false;
            console.error("[AnySkill location] Could not confirm offline status after tracking failed", rollbackError);
          }
          setProfile((current) => current ? { ...current, ...updated, ...(current.skillRates ? { skillRates: current.skillRates } : {}), ...(current.ratings ? { ratings: current.ratings } : {}), isAvailable: false } : { ...updated, isAvailable: false });
          if (!offlineConfirmed) {
            setError("Live location could not start, and AnySkill could not confirm your offline status. Restore your connection and retry before going online again.");
            return;
          }
          throw startError;
        }
        setProfile((current) => current ? { ...current, ...updated, ...(current.skillRates ? { skillRates: current.skillRates } : {}), ...(current.ratings ? { ratings: current.ratings } : {}) } : updated);
      } else {
        // Availability updates return only the base profile; preserve the skill-rate
        // and rating data loaded by GET /provider-profile.
        setProfile((current) => current ? { ...current, ...updated, ...(current.skillRates ? { skillRates: current.skillRates } : {}), ...(current.ratings ? { ratings: current.ratings } : {}) } : updated);
        await stopProviderLocationUpdates();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update your availability.");
    } finally {
      availabilityMutationInProgressRef.current = false;
      setSaving(false);
    }
  };

  // The API returns only approved, unpaused skills. Never fall back to draft skills here.
  const activeSkills = profile?.skillCategories ?? [];
  const hasPricedActiveSkills = activeSkills.length > 0 && activeSkills.every((category) => (profile?.skillRates ?? []).some((skill) => skill.category.trim().toLowerCase() === category.trim().toLowerCase() && (category.trim().toLowerCase() === "driving" ? Number(skill.perKilometreRate) >= 0.01 : Number(skill.hourlyRate) >= 0.01)));
  const canToggle = Boolean(profile && (profile.isAvailable || hasPricedActiveSkills));
  const isOnline = Boolean(profile?.isAvailable);

  const serviceAreaLabel = profile?.serviceAreas?.length
    ? profile.serviceAreas.map((area) => area.trim().split(/\\s+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ")).join(" · ")
    : "Add your service areas in your profile";
  const formattedEarnings = dailyEarnings
    ? `ZAR ${new Intl.NumberFormat("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(dailyEarnings.amount)}`
    : earningsLoading ? "Loading…" : "—";

  if (showEarningsDetails) {
    return (
      <View onLayout={onContentLayout} style={styles.root}>
        <View style={styles.earningsDetails}>
          <View style={styles.earningsDetailsHeader}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back from earnings details" onPress={() => setShowEarningsDetails(false)} style={styles.earningsBackButton}>
              <Text style={styles.earningsBackArrow}>‹</Text>
              <Text style={styles.earningsBackText}>Back</Text>
            </Pressable>
            <Text style={styles.earningsDetailsTitle}>Earnings</Text>
          </View>
          <Text style={styles.earningsDetailsPeriod}>TODAY</Text>
          <Text style={styles.earningsDetailsAmount}>{formattedEarnings}</Text>
          <Text style={styles.earningsDetailsCaption}>Your earnings from completed jobs today</Text>
          <View style={styles.earningsDetailsDivider} />
          <View style={styles.earningsDetailsRow}>
            <Text style={styles.earningsDetailsLabel}>Completed jobs</Text>
            <Text style={styles.earningsDetailsValue}>{dailyEarnings?.completedJobs ?? (earningsLoading ? "—" : "0")}</Text>
          </View>
          <View style={styles.earningsDetailsRow}>
            <Text style={styles.earningsDetailsLabel}>Your share</Text>
            <Text style={styles.earningsDetailsValue}>90%</Text>
          </View>
          <Text style={styles.earningsDetailsNote}>Earnings are recorded when a job is completed. Bank payout status is tracked separately.</Text>
          {earningsUnavailable ? <Text style={styles.earningsDetailsNote}>Today's earnings could not be refreshed. The amount shown is the last successfully loaded total.</Text> : null}
        </View>
      </View>
    );
  }

  return (
    <View onLayout={onContentLayout} style={styles.root}>
      <View style={styles.welcomeRow}>
        <View style={styles.welcomeCopy}>
          <Text style={styles.title} numberOfLines={1}>
            {loading ? "Welcome back" : "Hello, " + (profile?.publicName || "there")}
          </Text>
          <Text style={styles.subtitle}>Your business at a glance</Text>
        </View>
      </View>

      <View style={styles.availabilitySection}>
        <View style={styles.availabilityCopy}>
          {loading ? (
            <View accessibilityLabel="Loading availability" style={styles.availabilitySkeleton}>
              <SkeletonBlock width={132} height={13} />
              <SkeletonBlock width={190} height={10} />
            </View>
          ) : (
            <>
              <View style={styles.availabilityTitleRow}>
                <View style={[styles.statusDot, isOnline ? styles.onlineDot : styles.offlineDot]} />
                <Text style={[styles.availabilityTitle, isOnline ? styles.onlineText : styles.offlineText]}>{isOnline ? "You're online" : hasPausedSkills && activeSkills.length === 0 ? "Your skills are paused" : "You're offline"}</Text>
              </View>
              <Text style={styles.availabilityHint}>
                {isOnline
                  ? "Ready to receive nearby service requests"
                  : activeSkills.length === 0
                    ? hasPausedSkills
                      ? "Reactivate your skills to receive service requests."
                      : "Submit skills to become eligible for service request."
                    : "Go online when you're ready for work"}
              </Text>
            </>
          )}
        </View>
        {loading ? (
          <SkeletonBlock width={52} height={30} radius={18} />
        ) : canToggle ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Service Provider availability"
            accessibilityState={{ checked: isOnline, disabled: saving }}
            disabled={saving}
            onPress={() => { void setAvailability(!isOnline); }}
            style={[styles.toggleTouchTarget, saving && styles.toggleDisabled]}
          >
            <View style={[styles.toggleTrack, isOnline && styles.toggleTrackOn]}>
            <View style={[styles.toggleThumb, isOnline && styles.toggleThumbOn]}>
              {saving ? <ActivityIndicator size="small" color={C.primary} /> : null}
            </View>
            </View>
          </Pressable>
        ) : profile && activeSkills.length === 0 ? (hasPausedSkills ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Reactivate skills in profile" onPress={onManageProfile} style={styles.setupButton}>
            <Text style={styles.setupButtonText}>Reactivate skills</Text>
          </Pressable>
        ) : null) : (
          <Pressable accessibilityRole="button" accessibilityLabel="Set up Service Provider profile" onPress={onManageProfile} style={styles.setupButton}>
            <Text style={styles.setupButtonText}>Set up</Text>
          </Pressable>
        )}
      </View>

      {!loading && !canToggle && (!profile || activeSkills.length > 0) ? (
        <Text style={styles.setupHint}>
          {!profile
            ? "Complete your service profile before going online."
            : "Set an hourly rate for every active skill under Profile → My Skills before going online."}
        </Text>
      ) : null}

      <View style={styles.earningsSection}>
        <View style={styles.earningsHeader}>
          <View style={styles.earningsCopy}>
            <Text style={styles.earningsTitle}>Today's Earnings</Text>
            <Text style={styles.earningsAmount}>{formattedEarnings}</Text>
            <Text style={styles.earningsJobsCount}>
              {earningsLoading && !dailyEarnings
                ? "Loading completed jobs…"
                : `${dailyEarnings?.completedJobs ?? 0} ${dailyEarnings?.completedJobs === 1 ? "job" : "jobs"} completed today`}
            </Text>
          </View>
          <View style={styles.earningsActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View earnings"
              onPress={() => setShowEarningsDetails(true)}
              hitSlop={8}
              style={styles.viewEarningsButton}
            >
              <Text style={styles.viewEarningsText}>View earnings</Text>
              <Text style={styles.viewEarningsArrow}>›</Text>
            </Pressable>
          </View>
        </View>
      </View>

      <View style={styles.skillsSection}>
        <View style={styles.skillsSectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>Active Skills</Text>
            <Text style={styles.sectionSubtitle}>Your approved services and ratings</Text>
            {profile?.ratings?.overallIsRated ? (
              <Text style={styles.overallRating}>★ {profile.ratings.overall.toFixed(1)} · {profile.ratings.overallReviewCount} {profile.ratings.overallReviewCount === 1 ? "review" : "reviews"} overall</Text>
            ) : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Manage active skills" onPress={onManageProfile} hitSlop={8} style={styles.manageButton}>
            <Text style={styles.manageButtonText}>Manage</Text>
            <Text style={styles.manageArrow}>›</Text>
          </Pressable>
        </View>

        {loading ? (
          <ContentLoader variant="section" rows={3} />
        ) : activeSkills.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[
              styles.skillListContent,
              { width: `${Math.max(activeSkills.length, 4) * 25}%` },
            ]}
            accessibilityLabel="Your active skills"
          >
            {activeSkills.map((skill, index) => (
              <View key={skill + index} style={styles.skillItem}>
                <Text style={styles.skillItemIcon}>{getSkillGlyph(skill)}</Text>
                <Text numberOfLines={2} style={styles.skillItemName}>{skill}</Text>
                <Text style={styles.skillItemStatus}>Active</Text>
              </View>
            ))}
          </ScrollView>
        ) : (
          <View style={styles.emptySkills}>
            <Text style={styles.emptySkillsTitle}>{hasPausedSkills ? "Your skills are paused" : "No active skills yet"}</Text>
            <Text style={styles.emptySkillsText}>{hasPausedSkills ? "Reactivate at least one approved skill to start receiving service requests." : "Add approved skills to start receiving relevant service requests."}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Manage or reactivate skills" onPress={onManageProfile} style={styles.emptySkillsAction}>
              <Text style={styles.manageButtonText}>{hasPausedSkills ? "Reactivate skills" : "Manage skills"}</Text>
              <Text style={styles.manageArrow}>›</Text>
            </Pressable>
          </View>
        )}
      </View>

      <View style={styles.serviceAreaSection}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Service area</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit service areas and travel distance" onPress={onManageProfile} hitSlop={8} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 8 }}>
            <Text style={styles.manageButtonText}>Edit</Text>
          </Pressable>
        </View>
        <View style={styles.serviceAreaRow}>
          <View style={styles.serviceAreaIcon}>
            <Text style={styles.serviceAreaGlyph}>📍</Text>
          </View>
          <View style={styles.serviceAreaCopy}>
            <Text numberOfLines={2} style={styles.serviceAreaName}>{serviceAreaLabel}</Text>
            <Text style={styles.serviceAreaDistance}>
              {profile?.maxTravelDistanceKm ? "Up to " + profile.maxTravelDistanceKm + " km travel distance" : "Set your travel distance"}
            </Text>
          </View>
        </View>
      </View>

      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexGrow: 1, alignSelf: "stretch", paddingHorizontal: 10, backgroundColor: C.background, paddingTop: 8, paddingBottom: 26 },
  welcomeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 7, marginBottom: 10, paddingHorizontal: 4, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.border },
  welcomeCopy: { flex: 1, minWidth: 0 },
  title: { color: C.navy, fontSize: 23, lineHeight: 29, fontWeight: "900", letterSpacing: -0.6 },
  subtitle: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 3 },
  availabilitySection: { minHeight: 68, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 4, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  availabilityCopy: { flex: 1, minWidth: 0 },
  availabilitySkeleton: { gap: 8, paddingVertical: 2 },
  availabilityTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  availabilityTitle: { fontSize: 15, fontWeight: "900" },
  onlineText: { color: C.online },
  offlineText: { color: C.offline },
  availabilityHint: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 5 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  onlineDot: { backgroundColor: C.online },
  offlineDot: { backgroundColor: C.offline },
  toggleTouchTarget: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  toggleTrack: { width: 52, height: 30, borderRadius: 18, backgroundColor: "#C9D4E2", padding: 3, justifyContent: "center" },
  toggleTrackOn: { backgroundColor: C.online },
  toggleDisabled: { opacity: 0.6 },
  toggleThumb: { width: 24, height: 24, borderRadius: 12, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  toggleThumbOn: { alignSelf: "flex-end" },
  setupButton: { minHeight: 48, justifyContent: "center", paddingHorizontal: 12, borderRadius: 999, backgroundColor: C.primary },
  setupButtonText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800" },
  setupHint: { color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 8, paddingHorizontal: 3 },
  earningsSection: { marginTop: 0, paddingHorizontal: 4, paddingTop: 15, paddingBottom: 15, backgroundColor: C.background, borderBottomWidth: 1, borderBottomColor: C.border },
  earningsHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  earningsActions: { alignItems: "flex-end", gap: 5 },
  walletButton: { minHeight: 48, justifyContent: "center", paddingHorizontal: 12, borderRadius: 999, backgroundColor: C.primary },
  walletButtonText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  earningsCopy: { flex: 1 },
  earningsTitle: { color: C.navy, fontSize: 17, lineHeight: 21, fontWeight: "900", letterSpacing: -0.3 },
  earningsAmount: { color: C.navy, fontSize: 29, lineHeight: 36, fontWeight: "900", letterSpacing: -0.9, marginTop: 5 },
  earningsJobsCount: { color: C.muted, fontSize: 11, lineHeight: 15, fontWeight: "700", marginTop: 3 },
  viewEarningsButton: { minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, paddingLeft: 8 },
  viewEarningsText: { color: C.primary, fontSize: 11, fontWeight: "800" },
  viewEarningsArrow: { color: C.primary, fontSize: 20, lineHeight: 22 },
  earningsDetails: { marginTop: 12, paddingHorizontal: 4, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.border },
  earningsDetailsHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 22 },
  earningsBackButton: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 48, paddingHorizontal: 4 },
  earningsBackArrow: { color: C.primary, fontSize: 24, lineHeight: 25 },
  earningsBackText: { color: C.primary, fontSize: 12, fontWeight: "800" },
  earningsDetailsTitle: { color: C.navy, fontSize: 17, fontWeight: "900" },
  earningsDetailsPeriod: { color: C.muted, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  earningsDetailsAmount: { color: C.navy, fontSize: 30, lineHeight: 38, fontWeight: "900", marginTop: 5 },
  earningsDetailsCaption: { color: C.muted, fontSize: 11, marginTop: 3 },
  earningsDetailsDivider: { height: 1, backgroundColor: C.border, marginVertical: 14 },
  earningsDetailsRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8 },
  earningsDetailsLabel: { color: C.muted, fontSize: 12 },
  earningsDetailsValue: { color: C.navy, fontSize: 13, fontWeight: "800" },
  earningsDetailsNote: { color: C.muted, fontSize: 11, lineHeight: 15, marginTop: 10 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12 },
  skillsSectionHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10, marginBottom: 12 },
  sectionTitle: { color: C.navy, fontSize: 17, lineHeight: 21, fontWeight: "900", letterSpacing: -0.3 },
  skillsSection: { marginTop: 16, paddingHorizontal: 4, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: C.border },
  sectionSubtitle: { color: C.muted, fontSize: 11, lineHeight: 15, marginTop: 3 },
  overallRating: { color: C.primary, fontSize: 11, lineHeight: 15, fontWeight: "800", marginTop: 3 },
  manageButton: { flexDirection: "row", alignItems: "center", gap: 3, minHeight: 48, paddingHorizontal: 4 },
  manageButtonText: { color: C.primary, fontSize: 11, fontWeight: "800" },
  manageArrow: { color: C.primary, fontSize: 19, lineHeight: 21 },
  skillsLoader: { marginTop: 16 },
  skillListContent: { flexGrow: 1, flexDirection: "row", alignItems: "flex-start", justifyContent: "flex-start" },
  skillItem: { width: "25%", flexShrink: 0, minWidth: 0, alignItems: "center", justifyContent: "flex-start", paddingHorizontal: 2, gap: 4 },
  skillItemIcon: { color: C.primary, fontSize: 21, lineHeight: 25, fontWeight: "700", textAlign: "center" },
  skillItemName: { color: C.navy, fontSize: 11, lineHeight: 12, fontWeight: "800", textAlign: "center" },
  skillItemStatus: { color: C.online, fontSize: 11, lineHeight: 10, fontWeight: "800", textAlign: "center" },
  expandSkills: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 7 },
  expandSkillsText: { color: C.primary, fontSize: 11, fontWeight: "800" },
  expandSkillsArrow: { color: C.primary, fontSize: 14, fontWeight: "800" },
  emptySkills: { paddingVertical: 15, borderTopWidth: 1, borderColor: C.border },
  emptySkillsTitle: { color: C.navy, fontSize: 13, fontWeight: "800" },
  emptySkillsText: { color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 5 },
  emptySkillsAction: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 5, marginTop: 8, minHeight: 48, paddingHorizontal: 4 },
  serviceAreaSection: { marginTop: 16, paddingHorizontal: 4 },
  serviceAreaRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderTopWidth: 1, borderColor: C.border },
  serviceAreaIcon: { width: 24, height: 28, alignItems: "center", justifyContent: "center" },
  serviceAreaGlyph: { color: C.primary, fontSize: 18 },
  serviceAreaCopy: { flex: 1, minWidth: 0 },
  serviceAreaName: { color: C.navy, fontSize: 12, lineHeight: 17, fontWeight: "700" },
  serviceAreaDistance: { color: C.muted, fontSize: 11, lineHeight: 15, marginTop: 3 },
  error: { color: C.danger, fontSize: 12, lineHeight: 18, marginTop: 14, fontWeight: "700" },
} as const);
