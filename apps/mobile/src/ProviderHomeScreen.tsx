import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "./api";
import { getInitialProviderLocation, startProviderLocationUpdates, stopProviderLocationUpdates } from "./provider-location";

type ProviderProfile = {
  publicName: string;
  hourlyRate?: string | number | null;
  skillRates?: Array<{ category: string; hourlyRate: string | number | null }>;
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
type ProviderOnboarding = { skillReviewStatuses?: ProviderSkillReview[] };

type DailyEarnings = {
  date: string;
  currency: "ZAR";
  amount: number;
  completedJobs: number;
  earningsBasis: "COMPLETED_JOBS" | string;
};

type Props = { onManageProfile: () => void; verified: boolean };

function getSkillGlyph(category: string): string {
  const value = category.toLowerCase();
  const icons: Array<[string[], string]> = [
    [["plumb", "pipe"], "⌁"],
    [["electric", "wiring"], "ϟ"],
    [["clean", "housekeep"], "✧"],
    [["garden", "landscap", "lawn"], "❋"],
    [["paint", "decorat"], "▧"],
    [["carpenter", "wood", "cabinet"], "⌑"],
    [["build", "mason", "brick", "construction"], "▦"],
    [["hair", "barber", "beaut"], "✂"],
    [["makeup", "make-up"], "◉"],
    [["photo", "video"], "▣"],
    [["cook", "cater", "chef", "baking"], "♨"],
    [["tutor", "teach", "lesson"], "▤"],
    [["computer", "it support", "software", "web", "tech"], "⌘"],
    [["mechanic", "auto", "vehicle"], "⚙"],
    [["moving", "搬运"], "▥"],
    [["security", "guard"], "⬡"],
    [["plaster", "til"], "▱"],
    [["delivery", "courier"], "↗"],
    [["massage", "wellness"], "✣"],
    [["sew", "tailor", "fashion"], "⌗"],
  ];
  return icons.find(([keywords]) => keywords.some((keyword) => value.includes(keyword)))?.[1] ?? "✦";
}

const C = {
  // AnySkill brand palette sampled from the supplied logo.
  navy: "#012353",
  ink: "#012353",
  muted: "#64748B",
  primary: "#0164CE",
  blue: "#0164CE",
  green: "#03762C",
  lime: "#7EDD1E",
  border: "#E2EAF3",
  background: "#FFFFFF",
  soft: "#EEF5FF",
  online: "#03762C",
  onlineSoft: "#EAF7EE",
  offline: "#64748B",
  offlineSoft: "#F1F4F8",
  danger: "#B42318",
};

export function ProviderHomeScreen({ onManageProfile, verified }: Props) {
  const [profile, setProfile] = useState<ProviderProfile | null>(null);
  const [dailyEarnings, setDailyEarnings] = useState<DailyEarnings | null>(null);
  const [loading, setLoading] = useState(true);
  const [earningsLoading, setEarningsLoading] = useState(true);
  const [earningsUnavailable, setEarningsUnavailable] = useState(false);
  const [showAllSkills, setShowAllSkills] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [providerProfile, onboarding] = await Promise.all([
        apiRequest<ProviderProfile | null>("/marketplace/provider-profile", {}, true),
        apiRequest<ProviderOnboarding>("/profile/onboarding", {}, true),
      ]);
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
      setError(e instanceof Error ? e.message : "Could not load your Provider profile.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const refreshEarnings = useCallback(async () => {
    try {
      const earnings = await apiRequest<DailyEarnings>("/marketplace/provider-earnings/today", {}, true);
      setDailyEarnings(earnings);
      setEarningsUnavailable(false);
    } catch {
      // Keep the last successful total visible if a temporary network error occurs.
      setEarningsUnavailable(true);
    } finally {
      setEarningsLoading(false);
    }
  }, []);

  // Keep earnings current as completed jobs are recorded while the Provider dashboard is open.
  useEffect(() => {
    void refreshEarnings();
    const interval = setInterval(() => { void refreshEarnings(); }, 30_000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshEarnings();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [refreshEarnings]);

  // Resume OS-managed location updates for Providers who are already online.
  useEffect(() => {
    if (!profile?.isAvailable) return;
    void startProviderLocationUpdates().catch(() => undefined);
  }, [profile?.isAvailable]);

  const setAvailability = async (next: boolean) => {
    if (!profile || saving) return;
    setSaving(true);
    setError("");
    try {
      // Capture a fresh, accurate fix before the API makes this Provider visible.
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
          // Never leave the Provider marked online if the OS tracking task
          // could not be started after the initial GPS fix was accepted.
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
          setProfile({ ...updated, isAvailable: false });
          throw startError;
        }
        setProfile(updated);
      } else {
        setProfile(updated);
        await stopProviderLocationUpdates();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update your availability.");
    } finally {
      setSaving(false);
    }
  };

  // The API returns only approved, unpaused skills. Never fall back to draft skills here.
  const activeSkills = profile?.skillCategories ?? [];
  const hasPricedActiveSkills = activeSkills.length > 0 && activeSkills.every((category) => (profile?.skillRates ?? []).some((skill) => skill.category.trim().toLowerCase() === category.trim().toLowerCase() && Number(skill.hourlyRate) >= 1));
  const canToggle = Boolean(profile && (profile.isAvailable || hasPricedActiveSkills));
  const isOnline = Boolean(profile?.isAvailable);

  const overallRating = profile?.ratings;
  const serviceAreaLabel = profile?.serviceAreas?.length
    ? profile.serviceAreas.join(" · ")
    : "Add your service areas in your profile";
  const formattedEarnings = dailyEarnings
    ? new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", maximumFractionDigits: 2 }).format(dailyEarnings.amount)
    : earningsLoading ? "Loading…" : "—";

  return (
    <View style={styles.root}>
      <View style={styles.welcomeRow}>
        <View style={styles.welcomeCopy}>
          <Text style={styles.eyebrow}>PROVIDER HOME</Text>
          <Text style={styles.title} numberOfLines={1}>
            {loading ? "Welcome back" : "Hello, " + (profile?.publicName || "there")}
          </Text>
          <Text style={styles.subtitle}>Your business at a glance</Text>
        </View>
        {verified ? (
          <View style={styles.verifiedBadge}>
            <Text style={styles.verifiedCheck}>✓</Text>
            <Text style={styles.verifiedText}>Verified</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.availabilityCard}>
        <View style={styles.availabilityCopy}>
          <View style={styles.availabilityTitleRow}>
            <View style={[styles.statusDot, isOnline ? styles.onlineDot : styles.offlineDot]} />
            <Text style={styles.availabilityTitle}>{loading ? "Checking availability" : isOnline ? "You're online" : "You're offline"}</Text>
          </View>
          <Text style={styles.availabilityHint}>
            {loading
              ? "Checking your service profile"
              : isOnline
                ? "Ready to receive nearby service requests"
                : "Go online when you're ready for work"}
          </Text>
        </View>
        {loading ? (
          <ActivityIndicator color={C.primary} />
        ) : canToggle ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Provider availability"
            accessibilityState={{ checked: isOnline, disabled: saving }}
            disabled={saving}
            onPress={() => { void setAvailability(!isOnline); }}
            style={[styles.toggleTrack, isOnline && styles.toggleTrackOn, saving && styles.toggleDisabled]}
          >
            <View style={[styles.toggleThumb, isOnline && styles.toggleThumbOn]}>
              {saving ? <ActivityIndicator size="small" color={C.primary} /> : null}
            </View>
          </Pressable>
        ) : (
          <Pressable accessibilityRole="button" onPress={onManageProfile} style={styles.setupButton}>
            <Text style={styles.setupButtonText}>Set up</Text>
          </Pressable>
        )}
      </View>

      {!loading && !canToggle ? (
        <Text style={styles.setupHint}>
          {!profile
            ? "Complete your service profile before going online."
            : "Set an hourly rate for every active skill under Profile → My Skills before going online."}
        </Text>
      ) : null}

      <View style={styles.earningsCard}>
        <View style={styles.earningsHeader}>
          <View>
            <Text style={styles.earningsLabel}>TODAY'S EARNINGS</Text>
            <Text style={styles.earningsAmount}>{formattedEarnings}</Text>
          </View>
          <View style={styles.earningsIcon}>
            <Text style={styles.earningsIconText}>R</Text>
          </View>
        </View>
        <View style={styles.earningsDivider} />
        <View style={styles.earningsFooter}>
          <Text style={styles.earningsJobs}>
            {dailyEarnings
              ? dailyEarnings.completedJobs + (dailyEarnings.completedJobs === 1 ? " job completed today" : " jobs completed today")
              : earningsLoading ? "Updating today's total…"
                : earningsUnavailable ? "Earnings temporarily unavailable"
                  : "No completed jobs today"}
          </Text>
          <Text style={styles.earningsBasis}>Recorded earnings</Text>
        </View>
        <Text style={styles.earningsNote}>Bank payout status is tracked separately.</Text>
      </View>

      <View style={styles.reputationSection}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Your reputation</Text>
          <Text style={styles.sectionCaption}>Customer feedback</Text>
        </View>
        <View style={styles.reputationRow}>
          <View style={styles.reputationMetric}>
            <View style={styles.ratingLine}>
              <Text style={styles.reputationValue}>
                {overallRating?.overallIsRated ? overallRating.overall.toFixed(1) : "—"}
              </Text>
              {overallRating?.overallIsRated ? <Text style={styles.ratingStar}>★</Text> : null}
            </View>
            <Text style={styles.reputationLabel}>Overall rating</Text>
            <Text style={styles.reputationDetail}>
              {overallRating?.overallIsRated
                ? overallRating.overallReviewCount + (overallRating.overallReviewCount === 1 ? " review" : " reviews")
                : "No reviews yet"}
            </Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.reputationMetric}>
            <Text style={styles.reputationValue}>{activeSkills.length}</Text>
            <Text style={styles.reputationLabel}>Active skills</Text>
            <Text style={styles.reputationDetail}>Approved services</Text>
          </View>
        </View>
      </View>

      <View style={styles.skillsSection}>
        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>Active Skills</Text>
            <Text style={styles.sectionSubtitle}>Your approved services and ratings</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={onManageProfile} hitSlop={8} style={styles.manageButton}>
            <Text style={styles.manageButtonText}>Manage</Text>
            <Text style={styles.manageArrow}>›</Text>
          </Pressable>
        </View>

        {loading ? (
          <ActivityIndicator color={C.primary} style={styles.skillsLoader} />
        ) : activeSkills.length ? (
          <>
            <View style={styles.skillList}>
              {activeSkills.slice(0, showAllSkills ? activeSkills.length : 6).map((skill, index) => {
                const skillRating = profile?.ratings?.skills?.find(
                  (item) => item.category.trim().toLowerCase() === skill.trim().toLowerCase(),
                );
                return (
                  <View key={skill + index} style={styles.skillRow}>
                    <View style={styles.skillIcon}>
                      <Text style={styles.skillIconGlyph}>{getSkillGlyph(skill)}</Text>
                    </View>
                    <View style={styles.skillCopy}>
                      <Text numberOfLines={2} style={styles.skillName}>{skill}</Text>
                      <Text style={styles.skillRating}>
                        {skillRating?.isRated
                          ? "★ " + skillRating.displayRating.toFixed(1) + "  ·  " + skillRating.reviewCount + (skillRating.reviewCount === 1 ? " review" : " reviews")
                          : "Not yet rated"}
                      </Text>
                    </View>
                    <View style={styles.activeIndicator}>
                      <View style={styles.activeIndicatorDot} />
                      <Text style={styles.activeIndicatorText}>Active</Text>
                    </View>
                  </View>
                );
              })}
            </View>
            {activeSkills.length > 6 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showAllSkills ? "Show fewer active skills" : "View all " + activeSkills.length + " active skills"}
                onPress={() => setShowAllSkills((current) => !current)}
                style={styles.expandSkills}
              >
                <Text style={styles.expandSkillsText}>
                  {showAllSkills ? "Show fewer skills" : "View all " + activeSkills.length + " skills"}
                </Text>
                <Text style={styles.expandSkillsArrow}>{showAllSkills ? "↑" : "↓"}</Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <View style={styles.emptySkills}>
            <Text style={styles.emptySkillsTitle}>No active skills yet</Text>
            <Text style={styles.emptySkillsText}>Add approved skills to start receiving relevant service requests.</Text>
            <Pressable accessibilityRole="button" onPress={onManageProfile} style={styles.emptySkillsAction}>
              <Text style={styles.manageButtonText}>Manage skills</Text>
              <Text style={styles.manageArrow}>›</Text>
            </Pressable>
          </View>
        )}
      </View>

      <View style={styles.serviceAreaSection}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Service area</Text>
          <Pressable accessibilityRole="button" onPress={onManageProfile} hitSlop={8}>
            <Text style={styles.manageButtonText}>Edit</Text>
          </Pressable>
        </View>
        <View style={styles.serviceAreaRow}>
          <View style={styles.serviceAreaIcon}>
            <Text style={styles.serviceAreaGlyph}>⌖</Text>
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
  root: { width: "100%", backgroundColor: C.background, paddingTop: 8, paddingBottom: 26 },
  welcomeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 4, paddingTop: 7, paddingBottom: 17 },
  welcomeCopy: { flex: 1, minWidth: 0 },
  eyebrow: { color: C.primary, fontSize: 9, fontWeight: "900", letterSpacing: 1.25, marginBottom: 6 },
  title: { color: C.navy, fontSize: 25, lineHeight: 31, fontWeight: "900", letterSpacing: -0.7 },
  subtitle: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 3 },
  verifiedBadge: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: C.onlineSoft, borderRadius: 18, paddingHorizontal: 9, paddingVertical: 7 },
  verifiedCheck: { color: C.online, fontSize: 12, fontWeight: "900" },
  verifiedText: { color: C.online, fontSize: 10, fontWeight: "800" },
  availabilityCard: { minHeight: 78, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, backgroundColor: C.soft, borderWidth: 1, borderColor: "#D8E8FF", borderRadius: 15, paddingHorizontal: 14, paddingVertical: 13 },
  availabilityCopy: { flex: 1, minWidth: 0 },
  availabilityTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  availabilityTitle: { color: C.navy, fontSize: 14, fontWeight: "900" },
  availabilityHint: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 5 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  onlineDot: { backgroundColor: C.online },
  offlineDot: { backgroundColor: C.offline },
  toggleTrack: { width: 52, height: 30, borderRadius: 18, backgroundColor: "#C9D4E2", padding: 3, justifyContent: "center" },
  toggleTrackOn: { backgroundColor: C.online },
  toggleDisabled: { opacity: 0.6 },
  toggleThumb: { width: 24, height: 24, borderRadius: 12, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  toggleThumbOn: { alignSelf: "flex-end" },
  setupButton: { minHeight: 36, justifyContent: "center", paddingHorizontal: 12, borderRadius: 10, backgroundColor: C.primary },
  setupButtonText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800" },
  setupHint: { color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 8, paddingHorizontal: 3 },
  earningsCard: { marginTop: 15, paddingHorizontal: 15, paddingTop: 15, paddingBottom: 12, borderRadius: 15, backgroundColor: C.navy },
  earningsHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  earningsLabel: { color: "#C9D9EE", fontSize: 9, fontWeight: "900", letterSpacing: 1.05 },
  earningsAmount: { color: "#FFFFFF", fontSize: 29, lineHeight: 36, fontWeight: "900", letterSpacing: -0.9, marginTop: 5 },
  earningsIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.13)", alignItems: "center", justifyContent: "center" },
  earningsIconText: { color: "#FFFFFF", fontSize: 18, fontWeight: "800" },
  earningsDivider: { height: 1, backgroundColor: "rgba(255,255,255,0.18)", marginTop: 12, marginBottom: 10 },
  earningsFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  earningsJobs: { color: "#FFFFFF", fontSize: 11, fontWeight: "700", flex: 1 },
  earningsBasis: { color: "#C9D9EE", fontSize: 9, fontWeight: "700" },
  earningsNote: { color: "#C9D9EE", fontSize: 9, lineHeight: 14, marginTop: 7 },
  reputationSection: { marginTop: 19 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10 },
  sectionTitle: { color: C.navy, fontSize: 16, lineHeight: 21, fontWeight: "900", letterSpacing: -0.3 },
  sectionCaption: { color: C.muted, fontSize: 10 },
  reputationRow: { flexDirection: "row", alignItems: "center", paddingVertical: 13, borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.border },
  reputationMetric: { flex: 1, minWidth: 0 },
  ratingLine: { flexDirection: "row", alignItems: "center", gap: 5 },
  reputationValue: { color: C.navy, fontSize: 22, lineHeight: 27, fontWeight: "900", letterSpacing: -0.5 },
  ratingStar: { color: "#D99A22", fontSize: 16 },
  reputationLabel: { color: C.navy, fontSize: 11, fontWeight: "800", marginTop: 3 },
  reputationDetail: { color: C.muted, fontSize: 10, marginTop: 2 },
  metricDivider: { width: 1, height: 42, backgroundColor: C.border, marginHorizontal: 14 },
  skillsSection: { marginTop: 21 },
  sectionSubtitle: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 3 },
  manageButton: { flexDirection: "row", alignItems: "center", gap: 3, minHeight: 34 },
  manageButtonText: { color: C.primary, fontSize: 11, fontWeight: "800" },
  manageArrow: { color: C.primary, fontSize: 19, lineHeight: 21 },
  skillsLoader: { marginTop: 16 },
  skillList: { borderTopWidth: 1, borderTopColor: C.border },
  skillRow: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.border },
  skillIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: C.soft, borderWidth: 1, borderColor: "#D8E8FF", alignItems: "center", justifyContent: "center" },
  skillIconGlyph: { color: C.primary, fontSize: 21, lineHeight: 25, fontWeight: "700" },
  skillCopy: { flex: 1, minWidth: 0 },
  skillName: { color: C.navy, fontSize: 12, lineHeight: 17, fontWeight: "800" },
  skillRating: { color: C.muted, fontSize: 10, lineHeight: 14, marginTop: 3 },
  activeIndicator: { flexDirection: "row", alignItems: "center", gap: 5 },
  activeIndicatorDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.online },
  activeIndicatorText: { color: C.online, fontSize: 9, fontWeight: "800" },
  expandSkills: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 7 },
  expandSkillsText: { color: C.primary, fontSize: 11, fontWeight: "800" },
  expandSkillsArrow: { color: C.primary, fontSize: 14, fontWeight: "800" },
  emptySkills: { paddingVertical: 15, borderTopWidth: 1, borderColor: C.border },
  emptySkillsTitle: { color: C.navy, fontSize: 13, fontWeight: "800" },
  emptySkillsText: { color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 5 },
  emptySkillsAction: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 5, marginTop: 8, minHeight: 30 },
  serviceAreaSection: { marginTop: 18 },
  serviceAreaRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, borderTopWidth: 1, borderColor: C.border },
  serviceAreaIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: C.soft, alignItems: "center", justifyContent: "center" },
  serviceAreaGlyph: { color: C.primary, fontSize: 20 },
  serviceAreaCopy: { flex: 1, minWidth: 0 },
  serviceAreaName: { color: C.navy, fontSize: 11, lineHeight: 16, fontWeight: "700" },
  serviceAreaDistance: { color: C.muted, fontSize: 10, marginTop: 3 },
  error: { color: C.danger, fontSize: 12, lineHeight: 18, marginTop: 14, fontWeight: "700" },
} as const);
