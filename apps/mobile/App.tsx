import { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavigationContainer, createNavigationContainerRef, useIsFocused } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { ContentLoader } from "./src/ContentLoader";
import { ErrorScreen } from "./src/ErrorScreen";
import type { ComponentRef, ErrorInfo, ReactNode } from "react";
import { exchangeCodeAsync, ResponseType } from "expo-auth-session";
import { useAuthRequest } from "expo-auth-session/providers/google";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import {
  ActivityIndicator, Animated, AppState, BackHandler, Easing, Image, type ImageSourcePropType, KeyboardAvoidingView, Linking, Platform, Pressable,
  ScrollView, StatusBar, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  AccountSummary, apiRequest, authenticatedImageSource, clearTokens, hasStoredAuthSession, IdentitySummary, saveTokens, signOut,
  AppNotification, fetchNotifications, markNotificationRead, subscribeApiConnection, type ApiConnectionIssue,
} from "./src/api";
import { ProviderJobScreen, type ProviderJob, type ProviderIncomingRequest, type SeekerRequest } from "./src/ProviderJobScreen";
import { IncomingRequestScreen } from "./src/IncomingRequestScreen";
import { ProviderHomeScreen } from "./src/ProviderHomeScreen";
import { ProviderWalletScreen } from "./src/ProviderWalletScreen";
import { JobActivitiesScreen } from "./src/JobActivitiesScreen";
import { RequestDetailsScreen } from "./src/RequestDetailsScreen";
import { OnboardingScreen } from "./src/OnboardingScreen";
import { ProfileScreen } from "./src/ProfileScreen";
import { WelcomeScreen } from "./src/WelcomeScreen";
import { stopProviderLocationUpdates } from "./src/provider-location";
import { clearMarketplaceCache, invalidateMarketplaceCache, readMarketplaceCache, writeMarketplaceCache } from "./src/marketplace-cache";

if (Platform.OS !== "web") {
  // Keep the native splash visible until the first screen and restored session are ready.
  void SplashScreen.preventAutoHideAsync().catch(() => undefined);

  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as { type?: string };
      const matchedRequest = data.type === "MATCHED_REQUEST";
      return {
        // Keep the normal system banner/list presentation. While the app is
        // foregrounded, the incoming screen supplies the continuous ringtone,
        // so suppress only the duplicate one-shot notification sound.
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: !matchedRequest,
        shouldSetBadge: false,
      };
    },
  });
}

const PUSH_INSTALLATION_ID_KEY = "anyskill.push.installation-id";

const PENDING_WELCOME_SKILL_KEY = "anyskill.auth.pending-welcome-skill";

async function persistPendingWelcomeSkill(skill: string | null): Promise<void> {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") {
      if (skill) window.sessionStorage.setItem(PENDING_WELCOME_SKILL_KEY, skill);
      else window.sessionStorage.removeItem(PENDING_WELCOME_SKILL_KEY);
    }
    return;
  }
  if (skill) await SecureStore.setItemAsync(PENDING_WELCOME_SKILL_KEY, skill);
  else await SecureStore.deleteItemAsync(PENDING_WELCOME_SKILL_KEY);
}

async function readPendingWelcomeSkill(): Promise<string | null> {
  if (Platform.OS === "web") {
    return typeof window !== "undefined" ? window.sessionStorage.getItem(PENDING_WELCOME_SKILL_KEY) : null;
  }
  return SecureStore.getItemAsync(PENDING_WELCOME_SKILL_KEY);
}


async function getPushInstallationId(): Promise<string> {
  let installationId = await SecureStore.getItemAsync(PUSH_INSTALLATION_ID_KEY);
  if (!installationId) {
    installationId = Crypto.randomUUID();
    await SecureStore.setItemAsync(PUSH_INSTALLATION_ID_KEY, installationId);
  }
  return installationId;
}
async function configureIncomingRequestNotifications() {
  // Expo notification categories are native-only; the browser uses the app
  // without native notification actions.
  if (Platform.OS === "web") return;

  await Notifications.setNotificationCategoryAsync("incoming_request", [
    {
      identifier: "ACCEPT_REQUEST",
      buttonTitle: "Accept",
      options: { isAuthenticationRequired: true, isDestructive: false, opensAppToForeground: true },
    },
    {
      identifier: "DECLINE_REQUEST",
      buttonTitle: "Decline",
      options: { isAuthenticationRequired: true, isDestructive: true, opensAppToForeground: true },
    },
  ]);

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("incoming_requests", {
      name: "Incoming service requests",
      description: "High-priority alerts when AnySkill matches you with a service request.",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 300, 150, 300],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "incoming_request.wav",
      bypassDnd: false,
      enableVibrate: true,
      showBadge: true,
    });
  }
}

type Screen = "startup" | "welcome" | "register" | "login" | "verify-email" | "verify-otp" | "complete-registration" | "forgot-password" | "reset-password-otp" | "reset-password" | "dashboard" | "provider-job" | "seeker-request" | "request-details" | "onboarding" | "profile-check" | "service-check" | "provider-wallet";
const SCREEN_ROUTES: Screen[] = ["startup", "welcome", "register", "login", "verify-email", "verify-otp", "complete-registration", "forgot-password", "reset-password-otp", "reset-password", "dashboard", "provider-job", "seeker-request", "request-details", "onboarding", "profile-check", "service-check", "provider-wallet"];
type RootStackParamList = Record<Screen, undefined>;
const RootStack = createNativeStackNavigator<RootStackParamList>();
const navigationRef = createNavigationContainerRef<RootStackParamList>();

function FocusedNativeRoute({ children }: { children: ReactNode }) {
  const focused = useIsFocused();
  return focused ? <>{children}</> : null;
}

type UserMode = "seeker" | "provider";
type AppTab = "home" | "activities" | "notifications" | "account";
type Tokens = { accessToken: string; refreshToken: string; tokenType: "Bearer"; expiresIn: number };

function isIdentityApproved(summary: IdentitySummary | null | undefined): boolean {
  if (!summary) return false;
  const latestCaseStatus = summary.latestCase?.status?.toLowerCase();
  // A latest review decision takes precedence over a potentially stale
  // account-level status. Legacy verified accounts without a case remain valid.
  if (latestCaseStatus) return latestCaseStatus === "verified" || latestCaseStatus === "approved";
  const accountStatus = summary.status.toLowerCase();
  return accountStatus === "verified" || accountStatus === "approved" || accountStatus === "identity_verified";
}
type MarketplaceRoleSummary = {
  seekerStatus: string;
  providerStatus: string;
  activeMode: "SEEKER" | "PROVIDER" | null;
  providerApplication: {
    status: string;
    submittedAt: string;
    reviewedAt: string | null;
    decisionReason: string | null;
  } | null;
};

type NotificationFilter = "all" | "unread";
type NotificationCategory = "service" | "identity" | "account";

function getNotificationCategory(notification: AppNotification): NotificationCategory {
  const text = `${notification.title} ${notification.body}`.toLowerCase();
  if (/identity|verification|selfie|document review/.test(text)) return "identity";
  if (/request|service|provider|job|offer|booking|activity|matched/.test(text)) return "service";
  return "account";
}

function getNotificationDateGroup(value: string): "Today" | "Yesterday" | "Earlier" {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Earlier";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((today - target) / 86400000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : "Earlier";
}

function getNotificationTimeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const elapsed = Math.max(0, Date.now() - date.getTime());
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr`;
  if (hours < 48) return "Yesterday";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const GOOGLE_DISCOVERY = {
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
};
const GOOGLE_WEB_AUTH_KEYS = {
  state: "anyskill.google.oauth.state",
  verifier: "anyskill.google.oauth.verifier",
  redirectUri: "anyskill.google.oauth.redirect-uri",
  flow: "anyskill.google.oauth.flow",
  mode: "anyskill.google.oauth.mode",
};

const C = {
  bg: "#F6F8FA", surface: "#FFFFFF", ink: "#15251E", muted: "#66756D",
  primary: "#176B55", border: "#E1E8E3", soft: "#E8F4ED",
  warning: "#FFF6E4", warningInk: "#78551A", danger: "#A12D2D",
};

function StartupLoader() {
  const rotation = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [rotation]);

  return (
    <Animated.View
      accessibilityLabel="Loading"
      style={[
        s.startupSpinner,
        {
          transform: [{
            rotate: rotation.interpolate({
              inputRange: [0, 1],
              outputRange: ["0deg", "360deg"],
            }),
          }],
        },
      ]}
    />
  );
}


type RenderErrorBoundaryProps = { screen: string; children: ReactNode };
type RenderErrorBoundaryState = { error: Error | null; componentStack: string };

class RenderErrorBoundary extends Component<RenderErrorBoundaryProps, RenderErrorBoundaryState> {
  state: RenderErrorBoundaryState = { error: null, componentStack: "" };

  static getDerivedStateFromError(error: Error): Partial<RenderErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const diagnostic = {
      screen: this.props.screen,
      message: error.message,
      stack: error.stack ?? null,
      componentStack: info.componentStack ?? "",
    };
    this.setState({ componentStack: diagnostic.componentStack });
    console.error("[AnySkill render diagnostic]", diagnostic);
  }

  componentDidUpdate(previousProps: RenderErrorBoundaryProps) {
    // Dashboard tabs and marketplace modes share the same route. Reset a
    // captured screen error when the user navigates to a different workspace,
    // without remounting the entire app tree on every tab change.
    if (previousProps.screen !== this.props.screen && this.state.error) {
      this.setState({ error: null, componentStack: "" });
    }
  }

  private retry = () => {
    this.setState({ error: null, componentStack: "" });
  };

  render() {
    if (!this.state.error) return this.props.children;
    return <ErrorScreen variant="unexpected" onRetry={this.retry} />;
  }
}


function ScreenContentContainer({
  plain,
  children,
  style,
  contentContainerStyle,
  scrollEnabled,
  keyboardDismissMode,
  keyboardShouldPersistTaps,
}: {
  plain: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  scrollEnabled?: boolean;
  keyboardDismissMode?: "none" | "on-drag" | "interactive";
  keyboardShouldPersistTaps?: "always" | "never" | "handled";
}) {
  if (plain) {
    return <View style={[style, contentContainerStyle]}>{children}</View>;
  }
  return (
    <ScrollView
      style={style}
      contentContainerStyle={contentContainerStyle}
      scrollEnabled={scrollEnabled}
      keyboardDismissMode={keyboardDismissMode}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
    >
      {children}
    </ScrollView>
  );
}

export default function App() {
  const [startupChecking, setStartupChecking] = useState(true);
  const [navigationReady, setNavigationReady] = useState(false);
  const [connectionIssue, setConnectionIssue] = useState<ApiConnectionIssue | null>(null);
  const [connectionRetrying, setConnectionRetrying] = useState(false);
  const retryApiConnection = useCallback(async () => {
    setConnectionRetrying(true);
    try {
      await apiRequest<{ status: string }>("/health");
      setConnectionIssue(null);
    } catch {
      // The API connection listener keeps the full-screen recovery state active.
    } finally {
      setConnectionRetrying(false);
    }
  }, []);

  useEffect(() => subscribeApiConnection(setConnectionIssue), []);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const handleOffline = () => setConnectionIssue({ kind: "offline" });
    const handleOnline = () => { void retryApiConnection(); };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    if (typeof navigator !== "undefined" && navigator.onLine === false) handleOffline();
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [retryApiConnection]);
  const [navigationRevision, setNavigationRevision] = useState(0);
  const [screen, setScreenState] = useState<Screen>("startup");
  const setScreen = useCallback((nextScreen: Screen, options?: { preserveCurrent?: boolean }) => {
    setScreenState(nextScreen);
    setNavigationRevision((revision) => revision + 1);
    if (Platform.OS !== "web" && navigationRef.isReady() && navigationRef.getCurrentRoute()?.name !== nextScreen) {
      const currentRoute = navigationRef.getCurrentRoute()?.name as Screen | undefined;
      const authenticationRoutes: Screen[] = ["welcome", "register", "login", "verify-email", "verify-otp", "complete-registration", "forgot-password", "reset-password-otp", "reset-password", "onboarding", "profile-check", "service-check"];
      if (nextScreen === "welcome" || (nextScreen === "dashboard" && currentRoute && authenticationRoutes.includes(currentRoute))) {
        navigationRef.resetRoot({ index: 0, routes: [{ name: nextScreen }] });
      } else {
        navigationRef.navigate(nextScreen);
      }
    }
  }, []);
  const [activeTab, setActiveTab] = useState<AppTab>("home");
  const [walletReturnTab, setWalletReturnTab] = useState<AppTab>("home");
  const [activitiesRefreshKey, setActivitiesRefreshKey] = useState(0);
  const [mode, setMode] = useState<UserMode>("seeker");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const otpInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [otpResendSeconds, setOtpResendSeconds] = useState(0);
  const [registrationToken, setRegistrationToken] = useState("");
  const [password, setPassword] = useState("");
  const [loginPasswordVisible, setLoginPasswordVisible] = useState(false);
  const [loginEmailFocused, setLoginEmailFocused] = useState(false);
  const [loginPasswordFocused, setLoginPasswordFocused] = useState(false);
  const [registerEmailFocused, setRegisterEmailFocused] = useState(false);
  const loginEmailInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const loginPasswordInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [newPassword, setNewPassword] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showRegistrationPassword, setShowRegistrationPassword] = useState(false);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [roleSummary, setRoleSummary] = useState<MarketplaceRoleSummary | null>(null);
  const [providerApplicationName, setProviderApplicationName] = useState("");
  const [providerApplicationSkills, setProviderApplicationSkills] = useState("");
  const [providerApplicationPortfolio, setProviderApplicationPortfolio] = useState("");
  const [providerApplicationQualifications, setProviderApplicationQualifications] = useState("");
  const [identity, setIdentity] = useState<IdentitySummary | null>(null);
  const [avatarImageSource, setAvatarImageSource] = useState<ImageSourcePropType | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationFilter, setNotificationFilter] = useState<NotificationFilter>("all");
  const unreadNotificationCount = notifications.filter((notification) => !notification.readAt).length;
  const visibleNotifications = useMemo(() => {
    const filtered = notificationFilter === "unread" ? notifications.filter((item) => !item.readAt) : notifications;
    return [...filtered].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [notifications, notificationFilter]);
  const notificationGroups = useMemo(() => {
    const groups: { title: "Today" | "Yesterday" | "Earlier"; items: AppNotification[] }[] = [];
    for (const item of visibleNotifications) {
      const title = getNotificationDateGroup(item.createdAt);
      let group = groups.find((entry) => entry.title === title);
      if (!group) {
        group = { title, items: [] };
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }, [visibleNotifications]);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [profileComplete, setProfileComplete] = useState(false);
  const [pendingAcceptRequestId, setPendingAcceptRequestId] = useState<string | null>(null);
  const [pendingIncomingPushId, setPendingIncomingPushId] = useState<string | null>(null);
  const [activeIncomingRequestId, setActiveIncomingRequestId] = useState<string | null>(null);
  const activeIncomingRequestIdRef = useRef<string | null>(null);
  const pendingNativeIncomingRequestId = useRef<string | null>(null);
  const openingIncomingRequestIds = useRef<Set<string>>(new Set());
  const [nativeIncomingLinkRevision, setNativeIncomingLinkRevision] = useState(0);
  const [pendingProviderJobId, setPendingProviderJobId] = useState<string | null>(null);
  const [pendingSeekerRequestId, setPendingSeekerRequestId] = useState<string | null>(null);
  const [pendingWelcomeSkill, setPendingWelcomeSkill] = useState<string | null>(null);
  const [selectedActivityRequestId, setSelectedActivityRequestId] = useState<string | null>(null);
  const [pendingProviderOfferRequestId, setPendingProviderOfferRequestId] = useState<string | null>(null);
  const [initialProviderJobs, setInitialProviderJobs] = useState<ProviderJob[] | null>(() => readMarketplaceCache("providerJobs"));
  const [initialProviderRequests, setInitialProviderRequests] = useState<ProviderIncomingRequest[] | null>(() => readMarketplaceCache("providerRequests"));
  const [initialSeekerRequests, setInitialSeekerRequests] = useState<SeekerRequest[] | null>(() => readMarketplaceCache("seekerRequests"));
  // One account-scoped snapshot cache is shared by Customer and Service Provider screens.
  // Identical poll responses preserve object identity and avoid unnecessary rerenders.
  const cacheProviderJobs = useCallback((jobs: ProviderJob[]) => {
    const stable = writeMarketplaceCache("providerJobs", jobs);
    setInitialProviderJobs((current) => current === stable ? current : stable);
  }, []);
  const cacheProviderRequests = useCallback((requests: ProviderIncomingRequest[]) => {
    const stable = writeMarketplaceCache("providerRequests", requests);
    setInitialProviderRequests((current) => current === stable ? current : stable);
  }, []);
  const cacheSeekerRequests = useCallback((requests: SeekerRequest[]) => {
    const stable = writeMarketplaceCache("seekerRequests", requests);
    setInitialSeekerRequests((current) => current === stable ? current : stable);
  }, []);
  const dismissedIncomingRequestIds = useRef<Set<string>>(new Set());
  const handledNotificationResponses = useRef<Set<string>>(new Set());
  const pendingNotificationResponse = useRef<Notifications.NotificationResponse | null>(null);
  const [busy, setBusy] = useState(false);
  // Prevent native Google sign-in and account-link flows from overlapping.
  const googleAuthInProgress = useRef(false);
  const authSubmissionInProgress = useRef(false);
  const marketplaceRoleMutationInProgressRef = useRef(false);
  const logoutInProgress = useRef(false);
  const accountDeletionInProgress = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "not-configured.apps.googleusercontent.com";
  const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? "not-configured.apps.googleusercontent.com";
  const googleAndroidClientId = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ?? "not-configured.apps.googleusercontent.com";
  const googleConfigured = Platform.OS === "android"
    ? Boolean(process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID)
    : Platform.OS === "ios"
      ? Boolean(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID)
      : Boolean(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID);
  const [googleRequest, , promptGoogle] = useAuthRequest(
    {
      webClientId: googleWebClientId,
      iosClientId: googleIosClientId,
      androidClientId: googleAndroidClientId,
      responseType: ResponseType.Code,
      usePKCE: true,
      // Both web and native redeem the authorization code explicitly:
      // web on the callback, native with PKCE immediately after the browser returns.
      shouldAutoExchangeCode: false,
      selectAccount: true,
    },
    {
      // Google Android OAuth uses this exact single-slash custom-scheme callback.
      // The native option is ignored on web, where AuthSession uses window.location.
      native: "com.anyskill.mobile:/oauthredirect",
    },
  );

  useEffect(() => {
    if (Platform.OS === "web") return;
    const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
    GoogleSignin.configure({
      ...(googleWebClientId ? { webClientId: googleWebClientId } : {}),
      ...(Platform.OS === "ios" && googleIosClientId
        ? { iosClientId: googleIosClientId }
        : {}),
      offlineAccess: false,
    });
    void configureIncomingRequestNotifications().catch((e) => {
      console.warn("[AnySkill notifications] Could not configure incoming request presentation.", e);
    });
  }, []);

  const feedback = () => { setMessage(""); setError(""); };
  const registrationEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const hasDualActiveRoles =
    (roleSummary?.seekerStatus ?? account?.seekerRoleStatus) === "ACTIVE" &&
    (roleSummary?.providerStatus ?? account?.providerRoleStatus) === "ACTIVE";

  // Background events may open the relevant work item, but dual-role users
  // keep their manually selected marketplace mode until they switch it.
  const autoSwitchMarketplaceMode = (nextMode: UserMode) => {
    if (hasDualActiveRoles) return;
    setMode(nextMode);
    void apiRequest<MarketplaceRoleSummary>("/marketplace/roles/active-mode", {
      method: "PATCH",
      body: JSON.stringify({ mode: nextMode.toUpperCase() }),
    }, true).then(setRoleSummary).catch(() => undefined);
  };

  const goTo = (next: Screen) => { feedback(); setScreen(next); };

  const refreshHomeEligibility = async (isCurrent: () => boolean = () => true) => {
    // Profile completion and identity approval are both required before
    // entering the marketplace. A failed identity-status lookup is fail-closed.
    const [profileResult, identityResult] = await Promise.allSettled([
      apiRequest<{
        profile?: { marketplaceRoles?: string[]; marketplaceRole?: string };
        skills?: unknown[];
        portfolio?: unknown[];
        sections?: { profile?: boolean; skills?: boolean; portfolio?: boolean };
        submittedAt?: string | null;
        onboardingApprovedAt?: string | null;
      }>("/profile/onboarding", {}, true),
      apiRequest<IdentitySummary>("/identity-verification/status", {}, true),
    ]);

    if (!isCurrent()) return false;
    if (profileResult.status === "rejected") {
      throw new Error("We could not verify your saved profile right now. Please try again.");
    }

    const onboarding = profileResult.value;
    const onboardingApproved = Boolean(onboarding.onboardingApprovedAt);
    setAccount((current) => current
      ? { ...current, onboardingApprovedAt: onboarding.onboardingApprovedAt ?? current.onboardingApprovedAt ?? null }
      : current);
    setProfileComplete(onboardingApproved);
    setIdentity(identityResult.status === "fulfilled" ? identityResult.value : null);
    // This timestamp is a permanent, server-issued approval marker. Later
    // profile/skill/identity maintenance must never send a completed account
    // back through onboarding.
    return onboardingApproved;
  };

  const routeAfterAuthentication = async (
    initialMode?: string,
    _onboardingApprovedAt?: string | null,
    rolesSnapshot?: MarketplaceRoleSummary,
    isCurrent: () => boolean = () => true,
  ) => {
    if (!isCurrent()) return;
    let selectedWelcomeSkill = pendingWelcomeSkill;
    if (!selectedWelcomeSkill) {
      selectedWelcomeSkill = await readPendingWelcomeSkill().catch(() => null);
      if (selectedWelcomeSkill && isCurrent()) setPendingWelcomeSkill(selectedWelcomeSkill);
    }
    if (!isCurrent()) return;

    // Onboarding is the mandatory first destination for every account that
    // has not received the server-issued onboarding approval marker. Do not
    // expose either marketplace workspace while this gate is incomplete.
    setError("");
    let onboardingApproved = false;
    try {
      onboardingApproved = await refreshHomeEligibility(isCurrent);
    } catch (e) {
      if (!isCurrent()) return;
      setError(e instanceof Error ? e.message : "We could not verify your onboarding status. Please retry.");
      setScreen("profile-check");
      return;
    }
    if (!isCurrent()) return;
    if (!onboardingApproved) {
      setActiveTab("home");
      setScreen("onboarding");
      return;
    }

    setActiveTab("home");
    setScreen("dashboard");

    // Restore persisted marketplace activity only after onboarding approval.
    try {
      const roles = rolesSnapshot ?? await apiRequest<MarketplaceRoleSummary>("/marketplace/roles", {}, true);
      if (!isCurrent()) return;
      const activeMode = (roles.activeMode ?? initialMode ?? account?.initialMode ?? "SEEKER").toLowerCase();
      if (activeMode === "provider" && roles.providerStatus !== "ACTIVE") {
        // An applicant awaiting Service Provider approval belongs in Account,
        // not in an unavailable provider workspace.
        setMode("provider");
        setActiveTab("account");
        setScreen("dashboard");
        return;
      }
      if (activeMode === "provider") {
        const jobs = await apiRequest<ProviderJob[] | null>("/marketplace/my-jobs/updates", {}, true);
        if (!isCurrent()) return;
        if (!Array.isArray(jobs)) throw new Error("Active services response was invalid.");
        cacheProviderJobs(jobs);
        const activeStatuses = ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"];
        const activeJob = jobs.find((job) => activeStatuses.includes(job.status));
        if (activeJob) {
          setPendingProviderJobId(activeJob.request.id);
          setMode("provider");
          setActiveTab("home");
          setScreen("provider-job");
          return;
        }
        const incoming = await apiRequest<{ items: ProviderIncomingRequest[] }>("/marketplace/incoming-requests", {}, true);
        if (!isCurrent()) return;
        cacheProviderRequests(incoming.items);
        const pendingOffer = incoming.items.find((request) =>
          request.status === "OPEN" && request.myResponse?.status === "OFFERED",
        );
        if (pendingOffer) {
          setPendingProviderOfferRequestId(pendingOffer.id);
          setMode("provider");
          setActiveTab("home");
          setScreen("provider-job");
          return;
        }
      } else {
        const requests = await apiRequest<SeekerRequest[]>("/marketplace/my-requests/updates", {}, true);
        if (!isCurrent()) return;
        cacheSeekerRequests(requests);
        const activeStatuses = ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"];
        const activeRequest = requests.find((request) =>
          request.status === "OPEN"
          || (request.jobEngagement != null && activeStatuses.includes(request.jobEngagement.status ?? "")),
        );
        if (activeRequest) {
          setPendingWelcomeSkill(null);
          void persistPendingWelcomeSkill(null).catch(() => undefined);
          setPendingSeekerRequestId(activeRequest.id);
          setMode("seeker");
          setActiveTab("home");
          setScreen("seeker-request");
          return;
        }
      }
      if (selectedWelcomeSkill && (roles.seekerStatus ?? roleSummary?.seekerStatus) === "ACTIVE") {
        setMode("seeker");
        setActiveTab("home");
        setPendingSeekerRequestId(null);
        setScreen("seeker-request");
      }
    } catch (e) {
      if (!isCurrent()) return;
      // Keep Home visible if activity restoration is temporarily unavailable.
      // A failed lookup is not treated as an empty list or a reason to block login.
      console.warn("[AnySkill marketplace] Could not restore active service in the background.", e);
    }
  };

  const refreshOnboardingApproval = async () => {
    const approved = await refreshHomeEligibility();
    if (approved) {
      await routeAfterAuthentication(account?.initialMode, account?.onboardingApprovedAt);
    }
    return approved;
  };

  const navigateHome = async () => {
    feedback();
    setActiveTab("home");
    setScreen("dashboard", { preserveCurrent: true });
    void refreshHomeEligibility().catch((e) => {
      console.warn("[AnySkill verification] Could not refresh profile/identity status in the background.", e);
    });
  };

  useEffect(() => {
    if (Platform.OS === "web") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (screen === "dashboard") {
        if (activeTab !== "home") {
          setActiveTab("home");
          return true;
        }
        return false;
      }
      if (screen === "request-details") {
        setSelectedActivityRequestId(null);
        setActiveTab("activities");
        setScreen("dashboard", { preserveCurrent: true });
        return true;
      }
      if (screen === "provider-wallet") {
        setActiveTab(walletReturnTab);
        setScreen("dashboard", { preserveCurrent: true });
        return true;
      }
      if (screen === "provider-job" || screen === "seeker-request" || screen === "onboarding") {
        setActiveTab("home");
        setScreen("dashboard", { preserveCurrent: true });
        return true;
      }
      if (screen === "verify-email" || screen === "verify-otp" || screen === "complete-registration") {
        setScreen("register");
        return true;
      }
      if (screen === "forgot-password" || screen === "reset-password-otp" || screen === "reset-password") {
        setScreen("login");
        return true;
      }
      if (screen === "register" || screen === "login" || screen === "profile-check" || screen === "service-check") {
        setScreen("welcome");
        return true;
      }
      // Let Android close the app from the welcome screen or dashboard home.
      return false;
    });
    return () => subscription.remove();
  }, [screen, activeTab, walletReturnTab, setScreen]);

  const prepareAcceptedProviderOffer = async (requestId: string) => {
    // Prepare destination data before switching. Keep the incoming request
    // visible until the Service Provider offer-review screen is ready.
    const [jobs, incoming] = await Promise.all([
      apiRequest<ProviderJob[]>("/marketplace/my-jobs", {}, true),
      apiRequest<{ items: ProviderIncomingRequest[] }>("/marketplace/incoming-requests", {}, true),
    ]);
    const acceptedRequest = incoming.items.find((item) => item.id === requestId && item.myResponse);
    if (!acceptedRequest?.myResponse) {
      throw new Error("Your acceptance was received, but the offer details are still syncing. Retry loading the offer.");
    }
    cacheProviderJobs(jobs);
    cacheProviderRequests(incoming.items);
    // Acceptance can originate from the full-screen modal or a system
    // notification action. Close the modal in both paths once the accepted
    // offer is ready, otherwise the global modal can remain above the job
    // workspace and allow a second response attempt.
    activeIncomingRequestIdRef.current = null;
    setActiveIncomingRequestId(null);
    setPendingAcceptRequestId(null);
    setPendingIncomingPushId(null);
    setPendingProviderOfferRequestId(requestId);
    setMode("provider");
    setActiveTab("home");
    setScreen("provider-job", { preserveCurrent: true });
  };

  const loadNotifications = async () => {
    if (!account) return;
    setNotificationsLoading(true);
    try {
      const latestNotifications = await fetchNotifications();
      setNotifications((current) => latestNotifications.map((notification) => {
        const currentNotification = current.find((entry) => entry.id === notification.id);
        return currentNotification?.readAt && !notification.readAt
          ? { ...notification, readAt: currentNotification.readAt }
          : notification;
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load notifications.");
    } finally {
      setNotificationsLoading(false);
    }
  };

  const establishAuthenticatedSession = async (tokens: Tokens) => {
    clearMarketplaceCache();
    try {
      await saveTokens(tokens);
    } catch (storageError) {
      // Never leave a previous or partially migrated session looking like the
      // newly authenticated account when secure persistence fails.
      await clearTokens().catch(() => undefined);
      throw new Error("We couldn't securely save your sign-in. Please try again.");
    }
    try {
      await loadAccount();
      return true;
    } catch (loadError) {
      const sessionStillStored = await hasStoredAuthSession().catch(() => false);
      if (!sessionStillStored) throw loadError;
      setError(loadError instanceof Error ? loadError.message : "You are signed in, but we could not load your account. Please retry.");
      setScreen("profile-check");
      return false;
    }
  };

  const loadAccount = async (isCurrent: () => boolean = () => true) => {
    const me = await apiRequest<AccountSummary>("/auth/me", {}, true);
    if (!isCurrent()) return;
    setAccount(me);
    let rolesSnapshot: MarketplaceRoleSummary;
    try {
      rolesSnapshot = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles", {}, true);
      if (!isCurrent()) return;
      setRoleSummary(rolesSnapshot);
      setMode((rolesSnapshot.activeMode ?? me.initialMode).toLowerCase() as UserMode);
    } catch {
      if (!isCurrent()) return;
      rolesSnapshot = {
        seekerStatus: me.seekerRoleStatus,
        providerStatus: me.providerRoleStatus,
        activeMode: me.activeMarketplaceMode,
        providerApplication: null,
      };
      setRoleSummary(rolesSnapshot);
      setMode((me.activeMarketplaceMode ?? me.initialMode).toLowerCase() as UserMode);
    }
    if (!isCurrent()) return;
    setIdentity(null);
    setProfileComplete(false);

    // Reuse the role snapshot already loaded for this session instead of
    // fetching /marketplace/roles a second time during startup restoration.
    await routeAfterAuthentication(me.initialMode, me.onboardingApprovedAt, rolesSnapshot, isCurrent);
  };

  const verifyEmailFromLink = async (url: string) => {
    const query = new URLSearchParams(url.split("?")[1] ?? "");
    if (!url.includes("verify-email")) return;
    const token = query.get("token");
    if (!token) return;
    setBusy(true);
    try {
      await apiRequest("/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) });
      setMessage("Email verified. You can now sign in.");
      setScreen("login");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Email verification failed.");
      setScreen("login");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!account || Platform.OS === "web") return;
    let cancelled = false;
    let registering = false;
    const registerDevice = async (requestPermission: boolean) => {
      if (registering || cancelled) return;
      registering = true;
      try {
        // Android 13+ does not show the notification permission prompt until at
        // least one channel exists. Configure the channel/category before asking.
        await configureIncomingRequestNotifications();
        let permission = await Notifications.getPermissionsAsync();
        if (permission.status !== "granted" && requestPermission) {
          permission = await Notifications.requestPermissionsAsync();
        }
        if (permission.status !== "granted" || cancelled) return;
        // Match app.json's EAS project identity; the fallback prevents an
        // omitted public EAS env var from silently disabling device registration.
        const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID
          || "e23992c5-708d-42fa-90c2-fcde9017e38e";
        const [token, installationId] = await Promise.all([
          Notifications.getExpoPushTokenAsync({ projectId }),
          getPushInstallationId(),
        ]);
        if (cancelled) return;
        await apiRequest("/notifications/devices", {
          method: "POST",
          body: JSON.stringify({
            expoPushToken: token.data,
            installationId,
            platform: Platform.OS,
          }),
        }, true);
      } catch (e) {
        console.warn("[AnySkill notifications] Push registration failed.", e);
      } finally {
        registering = false;
      }
    };

    // Request permission after sign-in, then refresh the token whenever the
    // app returns from another app so token rotation cannot leave stale devices.
    void registerDevice(true);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void registerDevice(false);
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [account?.id]);

  useEffect(() => {
    if (!account || activeTab !== "notifications") return;
    void loadNotifications();
  }, [account?.id, activeTab]);

  // Service Provider approvals can be completed by an administrator while the app is
  // already open. Refresh role and identity state on the Home tab so a Service Provider
  // account moves into its Service Provider dashboard without requiring sign-out.
  useEffect(() => {
    if (!account || account.initialMode !== "PROVIDER" || screen !== "dashboard" || activeTab !== "home") return;
    let cancelled = false;
    let syncing = false;
    const syncProviderApproval = async () => {
      if (cancelled || AppState.currentState !== "active" || syncing) return;
      syncing = true;
      try {
        const roles = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles", {}, true);
        if (cancelled) return;
        setRoleSummary((current) =>
          current && JSON.stringify(current) === JSON.stringify(roles) ? current : roles,
        );
        // Identity status and its signed avatar preview are refreshed by the
        // shared account-level identity refresh. Do not fetch a second preview
        // from the Service Provider Home poll, which would reload the header avatar.
        const currentIdentityStatus = (identity?.latestCase?.status ?? identity?.status ?? "not_started").toLowerCase();
        if (roles.providerStatus === "ACTIVE" && roles.seekerStatus !== "ACTIVE" && ["verified", "approved"].includes(currentIdentityStatus)) {
          setMode("provider");
          if (roles.activeMode !== "PROVIDER") {
            const updatedRoles = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles/active-mode", {
              method: "PATCH",
              body: JSON.stringify({ mode: "PROVIDER" }),
            }, true);
            if (!cancelled) setRoleSummary(updatedRoles);
          }
        }
      } catch {
        // Keep the last known Home state if a background refresh temporarily fails.
      } finally {
        syncing = false;
      }
    };
    void syncProviderApproval();
    // Approval changes are not time-critical to the second. Poll at a calmer
    // cadence so Home does not continually re-render while the user is idle.
    let interval: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!interval) interval = setInterval(() => { void syncProviderApproval(); }, 30000);
    };
    const stopPolling = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };
    if (AppState.currentState === "active") startPolling();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void syncProviderApproval();
        startPolling();
      } else {
        stopPolling();
      }
    });
    return () => {
      cancelled = true;
      stopPolling();
      subscription.remove();
    };
  }, [account?.id, account?.initialMode, screen, activeTab, identity?.status, identity?.latestCase?.status]);

  // Identity status may change while the app is backgrounded. Refresh it
  // only on foreground; the avatar now uses a stable authenticated API path.
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    const refreshIdentityStatus = async () => {
      try {
        const latest = await apiRequest<IdentitySummary>("/identity-verification/status", {}, true);
        if (!cancelled) setIdentity((current) => ({
          ...latest,
          previewAssetIds: latest.previewAssetIds ?? current?.previewAssetIds ?? {},
        }));
      } catch {
        // Preserve the last known identity status and currently loaded image.
      }
    };
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshIdentityStatus();
    });
    return () => { cancelled = true; subscription.remove(); };
  }, [account?.id]);

  // A verification selfie is private review evidence until the complete
  // onboarding approval gate has passed. Never expose a pending/rejected
  // applicant's selfie in the shared account avatar.
  const avatarApproved = Boolean(account?.onboardingApprovedAt) && isIdentityApproved(identity);
  const avatarAssetId = avatarApproved ? identity?.previewAssetIds?.ID_SELFIE ?? null : null;
  useEffect(() => {
    if (!account || !avatarAssetId) {
      setAvatarImageSource(null);
      return;
    }
    let cancelled = false;
    void authenticatedImageSource(`/identity-verification/media/${avatarAssetId}/content`)
      .then((source) => { if (!cancelled) setAvatarImageSource(source); })
      .catch(() => { if (!cancelled) setAvatarImageSource(null); });
    return () => { cancelled = true; };
  }, [account?.id, avatarAssetId]);

  useEffect(() => {
    activeIncomingRequestIdRef.current = activeIncomingRequestId;
  }, [activeIncomingRequestId]);

  const closeUnavailableIncomingRequest = (requestId: string) => {
    if (activeIncomingRequestIdRef.current === requestId) {
      activeIncomingRequestIdRef.current = null;
    }
    setActiveIncomingRequestId((activeId) => activeId === requestId ? null : activeId);
    setPendingAcceptRequestId((pendingId) => pendingId === requestId ? null : pendingId);
    setPendingIncomingPushId((pendingId) => pendingId === requestId ? null : pendingId);
    setActiveTab("home");
    setMode("provider");
    setScreen("dashboard");
  };

  const openMatchedRequest = async (requestId: string) => {
    if (!account || logoutInProgress.current || accountDeletionInProgress.current) return;
    // All incoming-request entry points (FCM, native deep link and foreground
    // reconciliation) must converge here. Never stack or replace an already
    // presented request while its modal is active.
    if (!requestId || activeIncomingRequestIdRef.current !== null || openingIncomingRequestIds.current.size > 0) return;
    openingIncomingRequestIds.current.add(requestId);
    try {
      // Push delivery can be delayed or duplicated. Never reopen an incoming
      // request after this Service Provider has already responded or the request closed.
      // The persisted API state, not the notification payload, is authoritative.
      try {
        const availability = await apiRequest<{ isAvailable: boolean }>(
          "/marketplace/provider-profile/availability",
          {},
          true,
        );
        if (!availability?.isAvailable) {
          closeUnavailableIncomingRequest(requestId);
          return;
        }
        // A request lookup may finish after sign-out begins. Do not let that
        // stale async continuation reopen account UI after credentials clear.
        if (logoutInProgress.current || accountDeletionInProgress.current || !(await hasStoredAuthSession())) return;
        // IncomingRequestScreen performs the authoritative full-detail lookup
        // before making its modal visible. Avoid fetching the same list twice.
      } catch {
        // Fail closed: an unverified or stale push must not interrupt the
        // Service Provider's current offer-review or active-service workspace.
        return;
      }

      dismissedIncomingRequestIds.current.delete(requestId);
      // Reserve the single incoming-request slot synchronously so a second
      // push/deep-link cannot race the React state update and replace this modal.
      activeIncomingRequestIdRef.current = requestId;
      setActiveIncomingRequestId(requestId);
      setPendingAcceptRequestId(requestId);
      setPendingIncomingPushId(requestId);
    } finally {
      openingIncomingRequestIds.current.delete(requestId);
    }
  };
  // Native Android full-screen notifications launch MainActivity with this URL.
  // Resolve the request from the authenticated API after session restoration; never
  // trust the push payload as the source of request state.
  useEffect(() => {
    if (Platform.OS === "web") return;
    const acceptIncomingUrl = (url: string | null | undefined) => {
      if (!url) return;
      const match = /^anyskill:\/\/incoming-request\/([^/?#]+)/.exec(url);
      if (!match) return;
      const encodedRequestId = match[1];
      if (!encodedRequestId) return;
      try {
        pendingNativeIncomingRequestId.current = decodeURIComponent(encodedRequestId);
        setNativeIncomingLinkRevision((revision) => revision + 1);
      } catch {
        // Ignore malformed notification deep links.
      }
    };
    void Linking.getInitialURL().then(acceptIncomingUrl).catch(() => undefined);
    const subscription = Linking.addEventListener("url", ({ url }) => acceptIncomingUrl(url));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (startupChecking || !account || roleSummary?.providerStatus !== "ACTIVE") return;
    const requestId = pendingNativeIncomingRequestId.current;
    if (!requestId) return;
    pendingNativeIncomingRequestId.current = null;
    void openMatchedRequest(requestId);
  }, [nativeIncomingLinkRevision, startupChecking, account?.id, roleSummary?.providerStatus]);

  const openProviderOffer = (requestId: string) => {
    if (!requestId) return;
    setActiveTab("home");
    autoSwitchMarketplaceMode("seeker");
    setScreen("dashboard");
    setMessage("A Service Provider has sent an offer. Check your Customer activities for the update.");
  };

  const handleNotificationResponse = (response: Notifications.NotificationResponse) => {
    // A notification action can cold-start the app. Wait until SecureStore
    // session restoration finishes before making authenticated API requests.
    if (startupChecking) {
      pendingNotificationResponse.current = response;
      return;
    }
    // Ignore late system actions after sign-out. A genuine cold-start response
    // is deferred above while startupChecking is still true.
    if (!account || logoutInProgress.current || accountDeletionInProgress.current) return;
    const data = response.notification.request.content.data as { type?: string; requestId?: string };
    const responseKey = response.notification.request.identifier + ":" + response.actionIdentifier;
    if (handledNotificationResponses.current.has(responseKey)) return;
    handledNotificationResponses.current.add(responseKey);
    if (handledNotificationResponses.current.size > 100) {
      const oldest = handledNotificationResponses.current.values().next().value;
      if (oldest) handledNotificationResponses.current.delete(oldest);
    }

    if (typeof data.requestId === "string" && data.type === "PROVIDER_RESPONSE") {
      openProviderOffer(data.requestId);
      return;
    }
    if (typeof data.requestId === "string" && data.type === "PROVIDER_OFFER_DECLINED") {
      setActiveIncomingRequestId(null);
      setPendingAcceptRequestId(null);
      setPendingIncomingPushId(null);
      setActiveTab("home");
      autoSwitchMarketplaceMode("provider");
      setScreen("dashboard");
      setMessage("The Customer declined your offer. You're back on your dashboard. Your availability setting has not changed.");
      return;
    }
    if (typeof data.requestId === "string" && data.type === "SERVICE_CANCELLED_BY_PROVIDER") {
      setActiveTab("home");
      autoSwitchMarketplaceMode("seeker");
      setScreen("dashboard");
      setMessage("Your Service Provider cancelled the service. Find another Service Provider to continue.");
      return;
    }
    if (typeof data.requestId === "string" && data.type === "SERVICE_CANCELLED_BY_SEEKER") {
      const cancelledRequestId = data.requestId;
      setActiveIncomingRequestId((current) => current === cancelledRequestId ? null : current);
      setPendingAcceptRequestId((current) => current === cancelledRequestId ? null : current);
      setPendingIncomingPushId((current) => current === cancelledRequestId ? null : current);
      dismissedIncomingRequestIds.current.add(cancelledRequestId);
      setActiveTab("home");
      autoSwitchMarketplaceMode("provider");
      setScreen("dashboard");
      setMessage("The Customer cancelled the service. You're back on your dashboard.");
      return;
    }
    if (data.type === "MATCHED_REQUEST" && typeof data.requestId === "string") {
      const requestId = data.requestId;
      if (response.actionIdentifier === "ACCEPT_REQUEST") {
        void apiRequest("/marketplace/requests/" + requestId + "/accept", {
          method: "POST",
        }, true).then(() => prepareAcceptedProviderOffer(requestId)).catch((e) => {
          setError(e instanceof Error ? e.message : "The request was accepted, but its offer screen could not be prepared.");
        });
        return;
      }
      if (response.actionIdentifier === "DECLINE_REQUEST") {
        void apiRequest("/marketplace/requests/" + requestId + "/decline", {
          method: "POST",
        }, true).then(() => {
          setActiveIncomingRequestId(null);
          setPendingAcceptRequestId(null);
          setMessage("Request declined.");
        }).catch((e) => {
          setError(e instanceof Error ? e.message : "Could not decline this request.");
          openMatchedRequest(requestId);
        });
        return;
      }
      openMatchedRequest(requestId);
      return;
    }
    setActiveTab("notifications");
    setScreen("dashboard");
    void loadNotifications();
  };

  useEffect(() => {
    if (!account || roleSummary?.providerStatus !== "ACTIVE" || !pendingIncomingPushId) return;
    if (!["dashboard", "onboarding"].includes(screen)) return;
    setPendingIncomingPushId(null);
    setActiveTab("home");
    autoSwitchMarketplaceMode("provider");
    setScreen("dashboard");
  }, [account?.id, roleSummary?.providerStatus, roleSummary?.seekerStatus, pendingIncomingPushId, screen]);

  // Reconcile incoming matches whenever an approved Service Provider is signed in.
  // This is a foreground fallback for missed/delayed pushes; the same request
  // validation and dedupe prevents reopening a dismissed or answered request.
  useEffect(() => {
    if (!account || roleSummary?.providerStatus !== "ACTIVE") return;
    let active = true;
    let checking = false;
    const reconcile = async () => {
      if (!active || AppState.currentState !== "active" || checking || activeIncomingRequestId) return;
      checking = true;
      try {
        const profile = await apiRequest<{ isAvailable: boolean }>("/marketplace/provider-profile/availability", {}, true);
        if (!active || !profile?.isAvailable) return;
        const result = await apiRequest<{ items: Array<{ id: string }> }>("/marketplace/incoming-requests/available", {}, true);
        if (!active || AppState.currentState !== "active") return;
        const next = result.items.find((item) =>
          !dismissedIncomingRequestIds.current.has(item.id),
        );
        if (next) void openMatchedRequest(next.id);
      } catch {
        // Retry on the next interval or when the app returns to the foreground.
      } finally { checking = false; }
    };
    void reconcile();
    let interval: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (!interval) interval = setInterval(() => { void reconcile(); }, 5000);
    };
    const stopPolling = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };
    if (AppState.currentState === "active") startPolling();
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void reconcile();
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
  }, [account?.id, roleSummary?.providerStatus, activeIncomingRequestId]);


  useEffect(() => {
    // Push notification listeners are only available in native app runtimes.
    if (Platform.OS === "web") return;

    const received = Notifications.addNotificationReceivedListener((notification) => {
      if (!account || logoutInProgress.current || accountDeletionInProgress.current) return;
      const data = notification.request.content.data as { type?: string; requestId?: string };
      if (data.type === "PROVIDER_RESPONSE" && typeof data.requestId === "string") {
        openProviderOffer(data.requestId);
        return;
      }
      if (data.type === "PROVIDER_OFFER_DECLINED") {
        setActiveIncomingRequestId(null);
        setPendingAcceptRequestId(null);
        setPendingIncomingPushId(null);
        setActiveTab("home");
        autoSwitchMarketplaceMode("provider");
        setScreen("dashboard");
        setMessage("The Customer declined your offer. You're back on your dashboard. Your availability setting has not changed.");
        return;
      }
      if (data.type === "SERVICE_CANCELLED_BY_PROVIDER") {
        setActiveTab("home"); autoSwitchMarketplaceMode("seeker"); setScreen("dashboard");
        setMessage("Your Service Provider cancelled the service. Find another Service Provider to continue.");
        return;
      }
      if (data.type === "SERVICE_CANCELLED_BY_SEEKER") {
        if (typeof data.requestId === "string") {
          const cancelledRequestId = data.requestId;
          setActiveIncomingRequestId((current) => current === cancelledRequestId ? null : current);
          setPendingAcceptRequestId((current) => current === cancelledRequestId ? null : current);
          setPendingIncomingPushId((current) => current === cancelledRequestId ? null : current);
          dismissedIncomingRequestIds.current.add(cancelledRequestId);
        }
        setActiveTab("home"); autoSwitchMarketplaceMode("provider"); setScreen("dashboard");
        setMessage("The Customer cancelled the service. You're back on your dashboard.");
        return;
      }
      if (data.type === "MATCHED_REQUEST" && typeof data.requestId === "string") {
        // In the foreground, show the incoming-request screen immediately.
        // Its audio player loops the ringtone until response, cancellation, or expiry.
        void openMatchedRequest(data.requestId);
      }
    });
    const response = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);
    void Notifications.getLastNotificationResponseAsync().then((lastResponse) => {
      if (!lastResponse) return;
      handleNotificationResponse(lastResponse);
      // Prevent a previously handled cold-start action from being replayed
      // on the next launch. Deferred responses are retained in the ref above.
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    }).catch(() => undefined);
    return () => { received.remove(); response.remove(); };
  }, [account?.id, roleSummary?.providerStatus, roleSummary?.seekerStatus]);

  useEffect(() => {
    if (startupChecking || !account || !pendingNotificationResponse.current) return;
    const response = pendingNotificationResponse.current;
    pendingNotificationResponse.current = null;
    handleNotificationResponse(response);
  }, [startupChecking, account?.id]);

  useEffect(() => {
    if (Platform.OS === "web" || startupChecking || !navigationReady) return;
    // Keep the native splash visible until both session restoration and the
    // navigation container have committed the restored destination route.
    void SplashScreen.hideAsync().catch(() => undefined);
  }, [startupChecking, navigationReady]);

  useEffect(() => {
    if (otpResendSeconds <= 0) return;
    const timer = setTimeout(() => {
      setOtpResendSeconds((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [otpResendSeconds]);

  useEffect(() => {
    let active = true;
    let restorationActive = true;
    const isCurrentRestoration = () => active && restorationActive;
    let startupTimeout: ReturnType<typeof setTimeout> | undefined;
    const startupStartedAt = Date.now();
    const minimumStartupDurationMs = 900;

    // Keep the branded startup screen visible briefly even when there is no
    // saved session and SecureStore returns immediately. Session restoration
    // can extend this naturally for signed-in users.
    const restoreStartupSession = async () => {
      try {
        const hasSession = await hasStoredAuthSession();
        console.info("[AnySkill startup] Stored session check completed", { hasSession });
        if (!active) return;
        if (!hasSession) {
          setScreen("welcome");
          return;
        }
        // A temporarily unreachable API must not leave the native launch
        // overlay spinning forever.
        await Promise.race([
          loadAccount(isCurrentRestoration),
          new Promise<never>((_, reject) => {
            startupTimeout = setTimeout(
              () => reject(new Error("Account restoration timed out after 15 seconds.")),
              15000,
            );
          }),
        ]);
      } catch (e) {
        restorationActive = false;
        console.warn("[AnySkill startup] Could not restore the saved session.", e);
        // If credentials remain stored, this was a recoverable startup failure
        // (for example, an unavailable API or the 15-second startup deadline).
        // Leave the user on the existing retry screen instead of exposing an
        // endless profile-check skeleton after the launch overlay disappears.
        const sessionStillStored = await hasStoredAuthSession().catch(() => false);
        if (active && sessionStillStored) {
          setError(e instanceof Error
            ? e.message
            : "We could not restore your account. Check your connection and try again.");
          setScreen("profile-check");
        } else if (active) {
          setScreen("welcome");
        }
      } finally {
        if (startupTimeout) clearTimeout(startupTimeout);
        const remainingStartupTime = Math.max(
          0,
          minimumStartupDurationMs - (Date.now() - startupStartedAt),
        );
        if (remainingStartupTime > 0) {
          await new Promise((resolve) => setTimeout(resolve, remainingStartupTime));
        }
        if (active) setStartupChecking(false);
      }
    };

    void Linking.getInitialURL()
      .then((url) => { if (url && active) void verifyEmailFromLink(url); })
      .catch((e) => console.warn("[AnySkill startup] Could not read the initial app link.", e));
    void restoreStartupSession();

    const subscription = Linking.addEventListener("url", ({ url }) => { void verifyEmailFromLink(url); });
    return () => {
      active = false;
      restorationActive = false;
      if (startupTimeout) clearTimeout(startupTimeout);
      subscription.remove();
    };
  }, []);

  // A full-page redirect avoids popup/opener issues. The callback sends the
  // one-time code and PKCE verifier to the API for a server-side token exchange.
  useEffect(() => {
    if (Platform.OS !== "web") return;

    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const returnedState = params.get("state");
    const providerError = params.get("error");
    if (!code && !providerError) return;

    const expectedState = window.sessionStorage.getItem(GOOGLE_WEB_AUTH_KEYS.state);
    const codeVerifier = window.sessionStorage.getItem(GOOGLE_WEB_AUTH_KEYS.verifier);
    const redirectUri = window.sessionStorage.getItem(GOOGLE_WEB_AUTH_KEYS.redirectUri);
    const flow = window.sessionStorage.getItem(GOOGLE_WEB_AUTH_KEYS.flow);
    const selectedMode = window.sessionStorage.getItem(GOOGLE_WEB_AUTH_KEYS.mode);

    // Remove the authorization response from the address bar before making
    // any API calls, and consume the one-time browser state.
    window.history.replaceState(
      {},
      document.title,
      window.location.pathname + window.location.hash,
    );
    Object.values(GOOGLE_WEB_AUTH_KEYS).forEach((key) => window.sessionStorage.removeItem(key));

    if (providerError) {
      setError(providerError === "access_denied"
        ? "Google sign-in was cancelled."
        : `Google sign-in failed: ${providerError}`);
      return;
    }
    if (!code || !returnedState || !expectedState || returnedState !== expectedState || !codeVerifier || !redirectUri) {
      setError("Google sign-in could not be verified. Please try again.");
      return;
    }

    const completeWebGoogleSignIn = async () => {
      setBusy(true);
      try {
        const authorizationCode = {
          code,
          codeVerifier,
          redirectUri,
        };

        if (flow === "link") {
          await apiRequest("/auth/google/link/exchange", {
            method: "POST",            body: JSON.stringify(authorizationCode),
          }, true);
          const me = await apiRequest<AccountSummary>("/auth/me", {}, true);
          setAccount(me);
          setMessage("Google account connected successfully.");
        } else {
          const tokens = await apiRequest<Tokens>("/auth/google/exchange", {
            method: "POST",
            body: JSON.stringify({
              ...authorizationCode,
              mode: selectedMode === "PROVIDER" ? "PROVIDER" : "SEEKER",
            }),
          });
          await establishAuthenticatedSession(tokens);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Google sign-in failed.");
      } finally {
        setBusy(false);
      }
    };

    void completeWebGoogleSignIn();
  }, []);

  const startWebGoogleRedirect = async (flow: "signin" | "link") => {
    if (Platform.OS !== "web" || !googleRequest) return;
    if (!googleRequest.codeVerifier || !googleRequest.state || !googleRequest.redirectUri) {
      setError("Google sign-in is still preparing its secure request. Please try again.");
      return;
    }

    googleAuthInProgress.current = true;
    setBusy(true);
    try {
      const authorizationUrl = await googleRequest.makeAuthUrlAsync(GOOGLE_DISCOVERY);
      window.sessionStorage.setItem(GOOGLE_WEB_AUTH_KEYS.state, googleRequest.state);
      window.sessionStorage.setItem(GOOGLE_WEB_AUTH_KEYS.verifier, googleRequest.codeVerifier);
      window.sessionStorage.setItem(GOOGLE_WEB_AUTH_KEYS.redirectUri, googleRequest.redirectUri);
      window.sessionStorage.setItem(GOOGLE_WEB_AUTH_KEYS.flow, flow);
      window.sessionStorage.setItem(GOOGLE_WEB_AUTH_KEYS.mode, mode.toUpperCase());
      window.location.assign(authorizationUrl);
    } catch (e) {
      googleAuthInProgress.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : "Could not start Google sign-in.");
    }
  };

  const register = async () => {
    if (!registrationEmailValid) {
      setError("Enter a valid email address to continue.");
      return;
    }
    if (authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const result = await apiRequest<{ message: string; resendAfterSeconds?: number }>("/auth/register", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), mode: mode.toUpperCase() }),
      });
      setMessage(result.message);
      setOtp("");
      setOtpResendSeconds(result.resendAfterSeconds ?? 60);
      setScreen("verify-otp");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send verification code.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const resendRegistrationOtp = async () => {
    if (busy || otpResendSeconds > 0) return;
    feedback();
    setBusy(true);
    try {
      const result = await apiRequest<{ message: string; resendAfterSeconds?: number }>("/auth/resend-registration-otp", {
        method: "POST",
        body: JSON.stringify({ email: email.trim() }),
      });
      setOtp("");
      setOtpResendSeconds(result.resendAfterSeconds ?? 60);
      otpInputRef.current?.focus();
      setMessage(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not resend verification code.");
    } finally {
      setBusy(false);
    }
  };

  const verifyRegistrationOtp = async () => {
    if (!/^\d{6}$/.test(otp) || authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const result = await apiRequest<{ registrationToken: string }>("/auth/verify-registration-otp", {
        method: "POST", body: JSON.stringify({ email: email.trim(), otp }),
      });
      setRegistrationToken(result.registrationToken);
      setScreen("complete-registration");
      setMessage("Email verified. Set a password to finish creating your account.");
    } catch (e) { setError(e instanceof Error ? e.message : "Code verification failed."); }
    finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const completeRegistration = async () => {
    if (!registrationToken || password.length < 12 || authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const tokens = await apiRequest<Tokens>("/auth/complete-registration", {
        method: "POST", body: JSON.stringify({ registrationToken, password }),
      });
      await establishAuthenticatedSession(tokens);
      setPassword("");
      setRegistrationToken("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not complete registration."); }
    finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const login = async () => {
    if (!email.trim() || password.length < 12 || authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    let loginSucceeded = false;
    try {
      const tokens = await apiRequest<Tokens>("/auth/login", {
        method: "POST", body: JSON.stringify({ email: email.trim(), password }),
      });
      loginSucceeded = true;
      await establishAuthenticatedSession(tokens);
      setPassword("");
    } catch (e) {
      // A successful login must not be undone because a follow-up account or
      // profile request failed temporarily. Keep valid credentials and use the
      // existing account-retry screen; only clear credentials when login itself
      // failed or the auth client has already determined the session is invalid.
      const sessionStillStored = loginSucceeded
        && await hasStoredAuthSession().catch(() => false);
      if (!sessionStillStored) await clearTokens();
      if (loginSucceeded && sessionStillStored) setScreen("profile-check");
      setError(e instanceof Error ? e.message : "Sign in failed.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const getNativeGoogleIdToken = async (): Promise<string | null> => {
    if (Platform.OS === "android") {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      // Clear only the Google Sign-In session cached by this app so Android
      // presents the device account chooser instead of silently reusing it.
      // This does not sign the user out of their AnySkill session or remove
      // any Google account from the device.
      await GoogleSignin.signOut();
    }
    const result = await GoogleSignin.signIn();
    if (result.type === "cancelled") {
      throw new Error(
        "Google closed sign-in without returning credentials. If you selected an account, verify that the SHA-1 certificate for this EAS development build is registered for Android package com.anyskill.mobile in the same Google project as the Web OAuth client, then rebuild and reinstall the APK.",
      );
    }
    const idToken = result.data.idToken;
    if (!idToken) throw new Error("Google sign-in did not return an ID token. Please try again.");
    return idToken;
  };

  const continueWithGoogle = async () => {
    if (googleAuthInProgress.current) return;
    feedback();
    if (Platform.OS === "web") {
      if (!googleConfigured) {
        setError("Google sign-in is not configured for this platform. Check its OAuth client ID in the mobile environment.");
        return;
      }
      if (!googleRequest) {
        setError("Google sign-in is still initializing. Please try again in a moment.");
        return;
      }
      await startWebGoogleRedirect("signin");
      return;
    }
    const nativeGoogleConfigured = Boolean(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID)
      && (Platform.OS === "android"
        ? Boolean(process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID)
        : Boolean(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID));
    if (!nativeGoogleConfigured) {
      setError("Google sign-in is not configured for this platform. Check its Google OAuth client IDs in the mobile environment.");
      return;
    }
    googleAuthInProgress.current = true;
    setBusy(true);
    try {
      const idToken = await getNativeGoogleIdToken();
      if (!idToken) return;
      const tokens = await apiRequest<Tokens>("/auth/google", {
        method: "POST",
        body: JSON.stringify({ idToken, mode: mode.toUpperCase() }),
      });
      await establishAuthenticatedSession(tokens);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Google sign-in failed.");
    } finally {
      googleAuthInProgress.current = false;
      setBusy(false);
    }
  };

  const connectGoogle = async () => {
    if (googleAuthInProgress.current) return;
    feedback();
    if (Platform.OS === "web") {
      if (!googleConfigured) {
        setError("Google sign-in is not configured for this platform. Check its OAuth client ID in the mobile environment.");
        return;
      }
      if (!googleRequest) {
        setError("Google sign-in is still initializing. Please try again in a moment.");
        return;
      }
      await startWebGoogleRedirect("link");
      return;
    }
    const nativeGoogleConfigured = Boolean(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID)
      && (Platform.OS === "android"
        ? Boolean(process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID)
        : Boolean(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID));
    if (!nativeGoogleConfigured) {
      setError("Google sign-in is not configured for this platform. Check its Google OAuth client IDs in the mobile environment.");
      return;
    }
    googleAuthInProgress.current = true;
    setBusy(true);
    try {
      const idToken = await getNativeGoogleIdToken();
      if (!idToken) return;
      await apiRequest("/auth/google/link", {
        method: "POST",
        body: JSON.stringify({ idToken }),
      }, true);
      const me = await apiRequest<AccountSummary>("/auth/me", {}, true);
      setAccount(me);
      setMessage("Google account connected successfully.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect Google account.");
    } finally {
      googleAuthInProgress.current = false;
      setBusy(false);
    }
  };

  const requestPasswordReset = async () => {
    if (authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const result = await apiRequest<{ message: string; resendAfterSeconds?: number }>("/auth/forgot-password", {
        method: "POST", body: JSON.stringify({ email: email.trim() }),
      });
      setOtp("");
      setOtpResendSeconds(result.resendAfterSeconds ?? 60);
      setMessage(result.message);
      setScreen("reset-password-otp");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not request password reset.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const resendPasswordResetOtp = async () => {
    if (busy || otpResendSeconds > 0 || authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const result = await apiRequest<{ message: string; resendAfterSeconds?: number }>("/auth/resend-password-reset-otp", {
        method: "POST", body: JSON.stringify({ email: email.trim() }),
      });
      setOtp("");
      setOtpResendSeconds(result.resendAfterSeconds ?? 60);
      otpInputRef.current?.focus();
      setMessage(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not resend password reset code.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const verifyPasswordResetOtp = async () => {
    if (authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const result = await apiRequest<{ resetToken: string }>("/auth/verify-password-reset-otp", {
        method: "POST", body: JSON.stringify({ email: email.trim(), otp }),
      });
      setResetToken(result.resetToken);
      setOtp("");
      setOtpResendSeconds(0);
      setNewPassword("");
      setShowNewPassword(false);
      setScreen("reset-password");
      setMessage("Code verified. Choose a new password.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Code verification failed.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const completePasswordReset = async () => {
    if (authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const tokens = await apiRequest<Tokens>("/auth/reset-password", {
        method: "POST", body: JSON.stringify({ token: resetToken, newPassword }),
      });
      clearMarketplaceCache();
      await saveTokens(tokens);
      setPassword("");
      setNewPassword("");
      setResetToken("");
      setOtp("");
      await loadAccount();
      setMessage("Password updated successfully. You are now signed in.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reset password.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const resendVerification = async () => {
    if (authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const result = await apiRequest<{ message: string }>("/auth/resend-verification", {
        method: "POST", body: JSON.stringify({ email: email.trim() }),
      });
      setMessage(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not resend verification email.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const startIdentityVerification = async () => {
    if (authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    feedback(); setBusy(true);
    try {
      const result = await apiRequest<{ status: string; message?: string }>(
        "/identity-verification/submit", { method: "POST", body: JSON.stringify({}) }, true,
      );
      const status = await apiRequest<IdentitySummary>("/identity-verification/status", {}, true);
      setIdentity(status);
      setMessage(result.message ?? "Your verification request has been recorded.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit verification request.");
    } finally { authSubmissionInProgress.current = false; setBusy(false); }
  };

  const refreshIdentityStatus = async () => {
    feedback(); setBusy(true);
    try {
      const status = await apiRequest<IdentitySummary>("/identity-verification/status", {}, true);
      setIdentity(status);
      setMessage(status.status === "verified" ? "Identity verification is approved." : `Verification status: ${formatStatus(status.status)}.`);
      await refreshHomeEligibility();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not refresh verification status."); }
    finally { setBusy(false); }
  };

  const refreshMarketplaceRoles = async () => {
    feedback(); setBusy(true);
    try {
      const roles = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles", {}, true);
      setRoleSummary(roles);
      if (roles.activeMode) setMode(roles.activeMode.toLowerCase() as UserMode);
      setMessage("Marketplace role status refreshed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not refresh marketplace roles.");
    } finally { setBusy(false); }
  };

  const switchMarketplaceMode = async (nextMode: UserMode, options?: { deferLocalMode?: boolean }): Promise<boolean> => {
    if (busy || marketplaceRoleMutationInProgressRef.current) return false;
    marketplaceRoleMutationInProgressRef.current = true;
    feedback(); setBusy(true);
    try {
      const roles = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles/active-mode", {
        method: "PATCH",
        body: JSON.stringify({ mode: nextMode.toUpperCase() }),
      }, true);
      setRoleSummary(roles);
      if (roles.activeMode && !options?.deferLocalMode) setMode(roles.activeMode.toLowerCase() as UserMode);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not switch marketplace mode.");
      return false;
    } finally { marketplaceRoleMutationInProgressRef.current = false; setBusy(false); }
  };

  const activateSeekerRole = async () => {
    if (marketplaceRoleMutationInProgressRef.current) return;
    marketplaceRoleMutationInProgressRef.current = true;
    feedback(); setBusy(true);
    try {
      const roles = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles/seeker/activate", { method: "POST" }, true);
      setRoleSummary(roles);
      if (roles.activeMode) setMode(roles.activeMode.toLowerCase() as UserMode);
      if (pendingWelcomeSkill && roles.seekerStatus === "ACTIVE" && profileComplete && verified) {
        const customerRoles = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles/active-mode", {
          method: "PATCH", body: JSON.stringify({ mode: "SEEKER" }),
        }, true);
        setRoleSummary(customerRoles);
        const requests = await apiRequest<SeekerRequest[]>("/marketplace/my-requests", {}, true);
        cacheSeekerRequests(requests);
        const activeStatuses = ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"];
        const activeRequest = requests.find((request) => request.status === "OPEN"
          || (request.jobEngagement != null && activeStatuses.includes(request.jobEngagement.status ?? "")));
        if (activeRequest) {
          setPendingWelcomeSkill(null);
          void persistPendingWelcomeSkill(null).catch(() => undefined);
          setPendingSeekerRequestId(activeRequest.id);
        } else {
          setPendingSeekerRequestId(null);
        }
        setMode("seeker");
        setActiveTab("home");
        setScreen("seeker-request");
      }
      setMessage("Customer role activated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not activate Customer mode.");
    } finally { marketplaceRoleMutationInProgressRef.current = false; setBusy(false); }
  };

  const submitProviderApplication = async () => {
    const skills = providerApplicationSkills.split(",").map((value) => value.trim()).filter(Boolean);
    const portfolio = providerApplicationPortfolio.split(",").map((value) => value.trim()).filter(Boolean);
    const qualifications = providerApplicationQualifications.split(",").map((value) => value.trim()).filter(Boolean);
    if (providerApplicationName.trim().length < 2 || skills.length === 0 || portfolio.length === 0) {
      setError("Enter your public name, at least one skill and at least one portfolio item.");
      return;
    }
    if (marketplaceRoleMutationInProgressRef.current) return;
    marketplaceRoleMutationInProgressRef.current = true;
    feedback(); setBusy(true);
    try {
      const roles = await apiRequest<MarketplaceRoleSummary>("/marketplace/roles/provider/applications", {
        method: "POST",
        body: JSON.stringify({
          publicName: providerApplicationName.trim(),
          skills,
          portfolio,
          qualifications,
        }),
      }, true);
      setRoleSummary(roles);
      setMessage("Your Service Provider application has been submitted for manual review. You can continue using your active role.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit your Service Provider application.");
    } finally { marketplaceRoleMutationInProgressRef.current = false; setBusy(false); }
  };

  const logout = async () => {
    if (logoutInProgress.current) return;
    logoutInProgress.current = true;
    setBusy(true);
    try {
      // Stop the OS location service immediately. Do not wait for network calls:
      // otherwise GPS events can continue while logout is waiting for the API.
      try {
        await stopProviderLocationUpdates();
      } catch (stopError) {
        console.error("[AnySkill location] Could not stop tracking during logout", stopError);
      }

      // Only Service Provider mode can access the provider profile endpoint.
      // Customer-mode logout must not make a provider-only request (403).
      if (mode === "provider") {
        try {
          const providerProfile = await apiRequest<{
            publicName: string;
            hourlyRate: string | number | null;
            assessmentFee: string | number;
            skillCategories: string[];
            serviceAreas: string[];
            deliveryModes: string[];
            isAvailable: boolean;
            maxTravelDistanceKm: number;
          } | null>("/marketplace/provider-profile", {}, true);
          if (providerProfile?.isAvailable) {
            await apiRequest("/marketplace/provider-profile", {
              method: "POST",
              body: JSON.stringify({
                publicName: providerProfile.publicName,
                ...(providerProfile.hourlyRate == null ? {} : { hourlyRate: Number(providerProfile.hourlyRate) }),
                assessmentFee: Number(providerProfile.assessmentFee),
                skillCategories: providerProfile.skillCategories,
                serviceAreas: providerProfile.serviceAreas,
                deliveryModes: providerProfile.deliveryModes,
                isAvailable: false,
                maxTravelDistanceKm: providerProfile.maxTravelDistanceKm,
              }),
            }, true);
          }
        } catch {
          // Continue signing out even if the API is unreachable or the session expired.
        }
      }

      // Detach this installation from the account before revoking its session,
      // otherwise push notifications could continue reaching a signed-out device.
      try {
        const installationId = await SecureStore.getItemAsync(PUSH_INSTALLATION_ID_KEY);
        if (installationId) {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 5_000);
          try {
            await apiRequest("/notifications/devices/" + encodeURIComponent(installationId), {
              method: "DELETE",
              signal: controller.signal,
            }, true);
          } finally {
            clearTimeout(timeout);
          }
        }
        if (Platform.OS !== "web") await Notifications.dismissAllNotificationsAsync();
      } catch (pushError) {
        console.warn("[AnySkill notifications] Could not detach push device during logout", pushError);
      }
      await signOut();
    } finally {
      clearMarketplaceCache();
      setInitialProviderJobs(null); setInitialProviderRequests(null); setInitialSeekerRequests(null);
      // A sign-out must also discard account-scoped notification/navigation
      // work. Otherwise an incoming modal or deferred cold-start response can
      // survive on the signed-out welcome screen or replay after another login.
      activeIncomingRequestIdRef.current = null;
      pendingNativeIncomingRequestId.current = null;
      pendingNotificationResponse.current = null;
      handledNotificationResponses.current.clear();
      dismissedIncomingRequestIds.current.clear();
      openingIncomingRequestIds.current.clear();
      if (Platform.OS !== "web") void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
      setActiveIncomingRequestId(null);
      setPendingAcceptRequestId(null);
      setPendingIncomingPushId(null);
      setPendingProviderJobId(null);
      setPendingSeekerRequestId(null);
       setPendingWelcomeSkill(null);
       void persistPendingWelcomeSkill(null).catch(() => undefined);
      setSelectedActivityRequestId(null);
      setPendingProviderOfferRequestId(null);
      setNotifications([]);
      setProfileComplete(false);
      setMode("seeker");
      setActiveTab("home");
      setAccount(null); setRoleSummary(null); setIdentity(null); setPassword(""); setScreen("welcome"); setBusy(false);
      logoutInProgress.current = false;
    }
  };

  const deleteProfile = async () => {
    if (deleteConfirmation.trim() !== "DELETE" || busy || accountDeletionInProgress.current) return;
    accountDeletionInProgress.current = true;
    feedback();
    setBusy(true);
    try {
      // Account deletion must not leave the OS location task collecting GPS
      // after the Provider's profile and session have been permanently removed.
      await stopProviderLocationUpdates();
      await apiRequest("/auth/account", { method: "DELETE" }, true);
      await clearTokens();
      clearMarketplaceCache();
      setInitialProviderJobs(null); setInitialProviderRequests(null); setInitialSeekerRequests(null);
      activeIncomingRequestIdRef.current = null;
      pendingNativeIncomingRequestId.current = null;
      pendingNotificationResponse.current = null;
      handledNotificationResponses.current.clear();
      dismissedIncomingRequestIds.current.clear();
      openingIncomingRequestIds.current.clear();
      if (Platform.OS !== "web") void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
      setActiveIncomingRequestId(null);
      setPendingAcceptRequestId(null);
      setPendingIncomingPushId(null);
      setPendingProviderJobId(null);
      setPendingSeekerRequestId(null);
      setSelectedActivityRequestId(null);
      setPendingProviderOfferRequestId(null);
      setAccount(null);
      setRoleSummary(null);
      setIdentity(null);
      setNotifications([]);
      setProfileComplete(false);
      setDeleteConfirmation("");
      setShowDeleteConfirmation(false);
      setActiveTab("home");
      setScreen("welcome");
      setMessage("Your AnySkill account has been deleted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete your account. Please try again.");
    } finally {
      accountDeletionInProgress.current = false;
      setBusy(false);
    }
  };

  const identityStatus = identity?.status ?? "not_started";
  const identityCaseStatus = (identity?.latestCase?.status ?? identityStatus).toLowerCase();
  // Keep the native Image keyed to the stored asset ID, never a signed URL.
  const avatarAssetKey = avatarAssetId ?? "profile-photo";
  // The latest verification case is authoritative when the account-level
  // summary has not yet caught up with an administrator's decision.
  const verified = isIdentityApproved(identity);
  const identityAwaitingReview = ["pending", "pending_review", "submitted", "in_review", "under_review"].includes(identityCaseStatus);

  // Home is available immediately; profile and identity eligibility are
  // reflected in the background and continue to gate restricted marketplace actions.

  const canRequestSkill = profileComplete && verified && roleSummary?.seekerStatus === "ACTIVE";
  // One shared platform header is reused by the app shell and full-screen workflows.
  const platformHeader: ReactNode = (
    <View style={[s.brandRow, screen === "dashboard" && activeTab === "home" && mode === "provider" && s.providerHomeHeader, screen === "dashboard" && activeTab === "home" && mode === "seeker" && s.seekerHomeHeader]}>
      <View style={s.brandLogoWrap}>
        <Image source={require("./assets/branding/anyskill-logo.png")} style={s.brandLogo} resizeMode="contain" accessibilityLabel="AnySkill logo" />
      </View>
      {account ? <View style={s.headerAvatarWrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open account"
          onPress={() => {
            setActiveTab("account");
            
            setScreen("dashboard", { preserveCurrent: true });
            feedback();
          }}
          style={s.headerAvatar}
        >
          {avatarImageSource
            ? <Image key={avatarAssetKey ?? "profile-photo"} source={avatarImageSource} style={s.headerAvatarImage} resizeMode="cover" fadeDuration={0} accessibilityLabel="Your profile photo" />
            : <Text style={s.headerAvatarText}>{(account.email?.trim()?.[0] ?? "U").toUpperCase()}</Text>}
        </Pressable>
        <View pointerEvents="none" accessibilityLabel={verified ? "Identity verified" : "Identity not verified"} style={[s.identityAvatarBadge, verified ? s.identityAvatarBadgeVerified : s.identityAvatarBadgeUnverified]}>
          <Text style={s.identityAvatarBadgeText}>{verified ? "✓" : "×"}</Text>
        </View>
      </View> : null}
    </View>
  );

  const renderAppShell = () => (
    <SafeAreaProvider>
      <SafeAreaView style={s.safe}>
      <RenderErrorBoundary key={screen} screen={screen === "dashboard" ? `${screen} / ${mode} / ${activeTab}` : screen}>
      <>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView style={s.flex} behavior={screen === "login" || screen === "register" ? (Platform.OS === "ios" ? "padding" : "height") : Platform.OS === "ios" ? "padding" : undefined}>
        {platformHeader}
        <ScreenContentContainer plain={screen === "welcome"} style={screen === "welcome" || screen === "login" || screen === "register" ? s.flex : undefined} keyboardDismissMode={screen === "login" || screen === "register" ? "on-drag" : "none"} scrollEnabled={screen !== "welcome" && screen !== "request-details" && !(screen === "dashboard" && activeTab === "home" && mode === "seeker")} contentContainerStyle={[s.content, screen === "welcome" && { flex: 1 }, activeTab === "account" && { paddingHorizontal: 0 }, screen === "dashboard" && activeTab === "home" && mode === "provider" && { paddingHorizontal: 0, paddingBottom: 0 }, screen === "dashboard" && activeTab === "home" && mode === "seeker" && { paddingBottom: 0 }, screen === "request-details" && { flexGrow: 1, paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 }, screen === "welcome" && { flexGrow: 1, paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 }, (screen === "login" || screen === "register") && { flexGrow: 1, paddingHorizontal: 0, paddingTop: 0, paddingBottom: 16 }]} keyboardShouldPersistTaps="handled">
          <View key={`${screen}-${activeTab}-${mode}-${navigationRevision}`} style={screen === "welcome" || screen === "request-details" ? { flex: 1, minWidth: 0, minHeight: 0 } : { flexGrow: 1 }}>
          {screen === "startup" && <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 22, backgroundColor: "#FFFFFF" }}>
            <Image source={require("./assets/branding/anyskill-logo.png")} style={s.startupLogo} resizeMode="contain" accessibilityLabel="AnySkill logo" />
            <StartupLoader />
          </View>}
          {screen === "profile-check" && <View style={s.form}>
            {error ? (
              <>
                <Text style={s.formTitle}>We couldn't load your account</Text>
                <Text style={s.subtitle}>{error}</Text>
                <Primary label={busy ? "Please wait..." : "Retry"} onPress={async () => {
                  feedback(); setBusy(true);
                  try { setError(""); await loadAccount(); }
                  catch (e) { setError(e instanceof Error ? e.message : "Could not reload your account. Please try again."); }
                  finally { setBusy(false); }
                }} disabled={busy} />
              </>
            ) : (
              <View style={s.profileContentSkeleton} accessibilityLabel="Loading account content">
                <View style={s.profileSkeletonHeading} />
                <View style={s.profileSkeletonLine} />
                <View style={s.profileSkeletonLineShort} />
                <View style={s.profileSkeletonBlock} />
              </View>
            )}
            <Secondary label="Sign out" onPress={() => { void logout(); }} />
          </View>}

          {screen === "service-check" && <View style={s.form}>
            {error ? <><Text style={s.formTitle}>We couldn't restore your service</Text><Text style={s.subtitle}>{error}</Text></> : <ContentLoader variant="section" rows={4} />}
            {error ? <Primary label={busy ? "Please wait..." : "Retry"} onPress={async () => {
              feedback(); setBusy(true);
              try {
                await routeAfterAuthentication(account?.initialMode, account?.onboardingApprovedAt);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not restore your active service. Please try again.");
                setScreen("service-check");
              } finally { setBusy(false); }
            }} disabled={busy} /> : null}
            <Secondary label="Sign out" onPress={() => { void logout(); }} />
          </View>}

          {screen === "welcome" && <WelcomeScreen
            onSignIn={() => goTo("login")}
            onSignUp={() => goTo("register")}
            onGoogle={() => { void continueWithGoogle(); }}
            onSelectSkill={(skillCategory) => {
              // The Welcome card uses a customer-facing label; the marketplace
              // category and all driving workflows use the canonical "Driving" value.
              const requestSkillCategory = skillCategory.trim().toLocaleLowerCase("en-ZA") === "driving (e-hailing)"
                ? "Driving"
                : skillCategory;
              setPendingWelcomeSkill(requestSkillCategory);
              void persistPendingWelcomeSkill(requestSkillCategory).catch((storageError) => {
                console.warn("[AnySkill welcome] Could not persist the selected skill.", storageError);
              });
              setMode("seeker");
              goTo("login");
            }}
            onSelectRole={(selectedMode) => {
              setMode(selectedMode);
              goTo("register");
            }}
          />}

          {screen === "register" && <View style={s.loginForm}>
            <View style={s.loginBrand}>
              <Text style={s.loginTitle}>Create your account</Text>
            </View>
            <View style={s.loginField}>
              <Text style={s.loginFieldLabel}>Email address</Text>
              <View style={[s.loginInputWrap, registerEmailFocused && s.loginInputWrapFocused]}>
                <View accessible={false} style={s.loginEmailIcon}><View style={s.loginEmailFoldLeft} /><View style={s.loginEmailFoldRight} /></View>
                <TextInput
                  accessibilityLabel="Email address"
                  value={email}
                  onChangeText={setEmail}
                  placeholder="Enter your email address"
                  placeholderTextColor="#94A3B8"
                  keyboardType="email-address"
                  textContentType="emailAddress"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  onFocus={() => setRegisterEmailFocused(true)}
                  onBlur={() => setRegisterEmailFocused(false)}
                  onSubmitEditing={() => { if (registrationEmailValid && !busy) void register(); }}
                  style={s.loginInput}
                />
              </View>
              {email.trim().length > 0 && !registrationEmailValid && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.registerFieldHint}>Enter a valid email address.</Text>}
            </View>
            <Pressable accessibilityRole="button" onPress={() => { void register(); }} disabled={busy || !registrationEmailValid} style={[s.loginPrimary, (busy || !registrationEmailValid) && s.disabled]}>
              <Text style={s.loginPrimaryText}>{busy ? "Please wait..." : "Send verification code"}</Text>
              <Text style={s.loginPrimaryArrow}>→</Text>
            </Pressable>
            <View style={s.loginDivider}>
              <View style={s.loginDividerLine} />
              <Text style={s.loginDividerText}>OR</Text>
              <View style={s.loginDividerLine} />
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Continue with Google" onPress={() => { void continueWithGoogle(); }} disabled={busy} style={[s.loginGoogleButton, busy && s.disabled]}>
              <Image source={require("./assets/branding/google-sign-in.png")} style={s.googleAuthIcon} resizeMode="contain" accessibilityLabel="Google" />
              <Text style={s.loginGoogleText}>Continue with Google</Text>
            </Pressable>
            <View style={s.loginCreateRow}>
              <Text style={s.loginMutedText}>Already have an account?</Text>
              <Pressable accessibilityRole="button" onPress={() => goTo("login")} hitSlop={8}>
                <Text style={s.loginCreateLink}>Sign in</Text>
              </Pressable>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to welcome" onPress={() => goTo("welcome")} android_ripple={{ color: "#E7EEF6", borderless: false }} style={({ pressed }) => [s.loginBack, pressed && s.loginBackPressed]}>
              <Text style={s.loginBackText}>← Back to welcome</Text>
            </Pressable>
          </View>}

          {screen === "login" && <View style={s.loginForm}>
            <View style={s.loginBrand}>
              <Text style={s.loginTitle}>Sign in to AnySkill</Text>
              <Text style={s.loginSubtitle}>Sign in to continue to your account.</Text>
            </View>
            <View style={s.loginField}>
              <Text style={s.loginFieldLabel}>Email address</Text>
              <View style={[s.loginInputWrap, loginEmailFocused && s.loginInputWrapFocused]}>
                <View accessible={false} style={s.loginEmailIcon}><View style={s.loginEmailFoldLeft} /><View style={s.loginEmailFoldRight} /></View>
                <TextInput ref={loginEmailInputRef} accessibilityLabel="Email address" value={email} onChangeText={setEmail} placeholder="Enter your email address" placeholderTextColor="#94A3B8" keyboardType="email-address" textContentType="emailAddress" autoComplete="email" autoCapitalize="none" autoCorrect={false} returnKeyType="next" onFocus={() => setLoginEmailFocused(true)} onBlur={() => setLoginEmailFocused(false)} onSubmitEditing={() => loginPasswordInputRef.current?.focus()} style={s.loginInput} />
              </View>
            </View>
            <View style={s.loginField}>
              <View style={s.loginPasswordLabelRow}>
                <Text style={s.loginFieldLabel}>Password</Text>
                <Pressable accessibilityRole="button" onPress={() => goTo("forgot-password")} hitSlop={8}>
                  <Text style={s.loginForgot}>Forgot password?</Text>
                </Pressable>
              </View>
              <View style={[s.loginInputWrap, loginPasswordFocused && s.loginInputWrapFocused]}>
                <View accessible={false} style={s.loginLockIcon}><View style={s.loginLockShackle} /><View style={s.loginLockBody}><View style={s.loginLockKeyhole} /></View></View>
                <TextInput ref={loginPasswordInputRef} accessibilityLabel="Password" value={password} onChangeText={setPassword} placeholder="Enter your password" placeholderTextColor="#94A3B8" secureTextEntry={!loginPasswordVisible} textContentType="password" autoComplete="current-password" autoCapitalize="none" autoCorrect={false} returnKeyType="go" onFocus={() => setLoginPasswordFocused(true)} onBlur={() => setLoginPasswordFocused(false)} onSubmitEditing={login} style={s.loginInput} />
                <Pressable accessibilityRole="button" accessibilityLabel={loginPasswordVisible ? "Hide password" : "Show password"} accessibilityState={{ selected: loginPasswordVisible }} hitSlop={10} onPress={() => setLoginPasswordVisible((visible) => !visible)} style={s.loginPasswordToggle}>
                  <Text style={s.loginPasswordToggleText}>{loginPasswordVisible ? "Hide" : "Show"}</Text>
                </Pressable>
              </View>
            </View>
            <Pressable accessibilityRole="button" onPress={login} disabled={busy || !email.trim() || password.length < 12} style={[s.loginPrimary, (busy || !email.trim() || password.length < 12) && s.disabled]}>
              <Text style={s.loginPrimaryText}>{busy ? "Please wait..." : "Sign in"}</Text>
              <Text style={s.loginPrimaryArrow}>→</Text>
            </Pressable>
            <View style={s.loginDivider}>
              <View style={s.loginDividerLine} />
              <Text style={s.loginDividerText}>OR</Text>
              <View style={s.loginDividerLine} />
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Continue with Google" onPress={() => { void continueWithGoogle(); }} disabled={busy} style={[s.loginGoogleButton, busy && s.disabled]}>
              <Image source={require("./assets/branding/google-sign-in.png")} style={s.googleAuthIcon} resizeMode="contain" accessibilityLabel="Google" />
              <Text style={s.loginGoogleText}>Continue with Google</Text>
            </Pressable>
            <View style={s.loginCreateRow}>
              <Text style={s.loginMutedText}>Don't have an account?</Text>
              <Pressable accessibilityRole="button" onPress={() => goTo("register")} hitSlop={8}>
                <Text style={s.loginCreateLink}>Create account</Text>
              </Pressable>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to welcome" onPress={() => goTo("welcome")} android_ripple={{ color: "#E7EEF6", borderless: false }} style={({ pressed }) => [s.loginBack, pressed && s.loginBackPressed]}>
              <Text style={s.loginBackText}>← Back to welcome</Text>
            </Pressable>
          </View>}

          {screen === "verify-otp" && <View style={s.form}>
            <Text style={s.kicker}>CHECK YOUR INBOX</Text>
            <Text style={s.formTitle}>Enter your code</Text>
            <Text style={s.subtitle}>We sent a six-digit code to {email}. It expires in 10 minutes.</Text>
            <View style={s.otpField}>
              <Text style={s.fieldLabel}>Six-digit verification code</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Verification code, ${otp.length} of 6 digits entered. Tap to enter code.`}
                onPress={() => otpInputRef.current?.focus()}
                style={s.otpBoxes}
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <View key={index} style={[
                    s.otpBox,
                    index === otp.length && otp.length < 6 && s.otpBoxActive,
                    otp.length === 6 && s.otpBoxFilled,
                  ]}>
                    <Text style={s.otpDigit}>{otp[index] ?? ""}</Text>
                  </View>
                ))}
                <TextInput
                  ref={otpInputRef}
                  value={otp}
                  onChangeText={(value) => setOtp(value.replace(/\D/g, "").slice(0, 6))}
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="sms-otp"
                  maxLength={6}
                  accessibilityLabel="Six-digit verification code"
                  caretHidden
                  style={s.otpInputOverlay}
                />
              </Pressable>
            </View>
            <Primary label="Verify email" onPress={verifyRegistrationOtp} disabled={busy || !/^\d{6}$/.test(otp)} />
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || otpResendSeconds > 0 }}
              disabled={busy || otpResendSeconds > 0}
              onPress={resendRegistrationOtp}
              style={s.resendCodeButton}
            >
              <Text style={[s.resendCodeText, (busy || otpResendSeconds > 0) && s.resendCodeDisabled]}>
                {otpResendSeconds > 0
                  ? `Resend code in 00:${String(otpResendSeconds).padStart(2, "0")}`
                  : "Resend code"}
              </Text>
            </Pressable>
            <TextButton label="Back" onPress={() => goTo("register")} />
          </View>}
          {screen === "complete-registration" && <View style={s.form}>
            <Text style={s.kicker}>EMAIL VERIFIED</Text>
            <Text style={s.formTitle}>Finish your account</Text>
            <Text style={s.subtitle}>Your email is verified. Set a password to finish registration. Your profile can be completed later in steps.</Text>
            <Field label="Create password" value={password} onChangeText={setPassword} placeholder="At least 12 characters" secureTextEntry={!showRegistrationPassword} textContentType="newPassword" autoComplete="new-password" />
            <TextButton label={showRegistrationPassword ? "Hide password" : "Show password"} onPress={() => setShowRegistrationPassword((visible) => !visible)} />
            <Primary label="Complete registration" onPress={completeRegistration} disabled={busy || password.length < 12 || !registrationToken} />
          </View>}

          {screen === "verify-email" && <View style={s.form}>
            <Text style={s.kicker}>CHECK YOUR INBOX</Text>
            <Text style={s.formTitle}>Verify your email</Text>
            <Text style={s.subtitle}>We sent a verification link to {email || "your email address"}. Open it on this device, then sign in.</Text>
            <View style={s.notice}>
              <Text style={s.noticeTitle}>Email verification is not identity verification.</Text>
              <Text style={s.noticeText}>You must also complete identity verification before using the marketplace.</Text>
            </View>
            <Primary label="Go to sign in" onPress={() => goTo("login")} />
            <Secondary label="Resend verification email" onPress={resendVerification} />
            <TextButton label="Back to start" onPress={() => goTo("welcome")} />
          </View>}

          {screen === "forgot-password" && <View style={s.form}>
            <Text style={s.kicker}>ACCOUNT RECOVERY</Text>
            <Text style={s.formTitle}>Reset your password</Text>
            <Text style={s.subtitle}>Enter your account email. If an account exists, we will send a six-digit reset code.</Text>
            <Field label="Email address" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" textContentType="emailAddress" autoComplete="email" />
            <Primary label="Send reset code" onPress={requestPasswordReset} disabled={busy || !email.trim()} />
            <TextButton label="Back to sign in" onPress={() => goTo("login")} />
          </View>}

          {screen === "reset-password-otp" && <View style={s.form}>
            <Text style={s.kicker}>CHECK YOUR INBOX</Text>
            <Text style={s.formTitle}>Enter your reset code</Text>
            <Text style={s.subtitle}>If an account exists for {email}, a six-digit code has been sent. It expires in 10 minutes.</Text>
            <View style={s.otpField}>
              <Text style={s.fieldLabel}>Six-digit reset code</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Password reset code, ${otp.length} of 6 digits entered. Tap to enter code.`}
                onPress={() => otpInputRef.current?.focus()}
                style={s.otpBoxes}
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <View key={index} style={[
                    s.otpBox,
                    index === otp.length && otp.length < 6 && s.otpBoxActive,
                    otp.length === 6 && s.otpBoxFilled,
                  ]}>
                    <Text style={s.otpDigit}>{otp[index] ?? ""}</Text>
                  </View>
                ))}
                <TextInput
                  ref={otpInputRef}
                  value={otp}
                  onChangeText={(value) => setOtp(value.replace(/\D/g, "").slice(0, 6))}
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="sms-otp"
                  maxLength={6}
                  accessibilityLabel="Six-digit password reset code"
                  caretHidden
                  style={s.otpInputOverlay}
                />
              </Pressable>
            </View>
            <Primary label="Verify code" onPress={verifyPasswordResetOtp} disabled={busy || !/^\d{6}$/.test(otp)} />
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || otpResendSeconds > 0 }}
              disabled={busy || otpResendSeconds > 0}
              onPress={resendPasswordResetOtp}
              style={s.resendCodeButton}
            >
              <Text style={[s.resendCodeText, (busy || otpResendSeconds > 0) && s.resendCodeDisabled]}>
                {otpResendSeconds > 0
                  ? `Resend code in 00:${String(otpResendSeconds).padStart(2, "0")}`
                  : "Resend code"}
              </Text>
            </Pressable>
            <TextButton label="Back to sign in" onPress={() => goTo("login")} />
          </View>}

          {screen === "reset-password" && <View style={s.form}>
            <Text style={s.kicker}>ACCOUNT RECOVERY</Text>
            <Text style={s.formTitle}>Choose a new password</Text>
            <Text style={s.subtitle}>Your password must contain at least 12 characters. Other active sessions will be signed out.</Text>
            <Field label="New password" value={newPassword} onChangeText={setNewPassword} placeholder="At least 12 characters" secureTextEntry={!showNewPassword} textContentType="newPassword" autoComplete="new-password" />
            <TextButton label={showNewPassword ? "Hide password" : "Show password"} onPress={() => setShowNewPassword((visible) => !visible)} />
            <Text style={s.helper}>{newPassword.length}/12 characters minimum</Text>
            <Primary label="Update password" onPress={completePasswordReset} disabled={busy || newPassword.length < 12 || !resetToken} />
          </View>}

          {screen === "onboarding" && account && <OnboardingScreen
            identityStatus={identityStatus}
            initialMode={account.initialMode}
            seekerRoleStatus={account.seekerRoleStatus}
            onBack={() => { void navigateHome(); }}
            onStartVerification={() => { void startIdentityVerification(); }}
            onIdentityUpdated={refreshOnboardingApproval}
            onComplete={async () => { await routeAfterAuthentication(account?.initialMode, account?.onboardingApprovedAt); }}
          />}

      {screen === "seeker-request" && account && mode === "seeker" && roleSummary?.seekerStatus === "ACTIVE" && <ProviderJobScreen
        platformHeader={platformHeader}
        mode="seeker"
        verified={verified}
        pendingRequestId={pendingAcceptRequestId}
        initialSeekerRequests={initialSeekerRequests}
        initialSeekerRequestId={pendingSeekerRequestId}
        initialSkillCategory={pendingWelcomeSkill}
        onInitialSkillCategoryApplied={() => {
          setPendingWelcomeSkill(null);
          void persistPendingWelcomeSkill(null).catch(() => undefined);
        }}
        onSeekerRequestOpened={() => setPendingSeekerRequestId(null)}
        onSeekerRequestsUpdated={cacheSeekerRequests}
        onModeChange={(nextMode) => { void switchMarketplaceMode(nextMode); }}
        onBack={() => { setPendingProviderJobId(null); setPendingSeekerRequestId(null); setActiveTab("home"); setScreen("dashboard"); feedback(); }}
        onIdentityRequired={(requestId) => {
          setPendingAcceptRequestId(requestId);
          setMessage("Identity verification is required before continuing. Your request has been saved so you can return after approval.");
          setScreen("dashboard");
        }}
        onStartVerification={() => { void startIdentityVerification(); }}
      />}

      {screen === "provider-job" && account && mode === "provider" && <ProviderJobScreen
        platformHeader={platformHeader}
        mode="provider"
        verified={verified}
        pendingRequestId={pendingAcceptRequestId}
        onModeChange={(nextMode) => { void switchMarketplaceMode(nextMode); }}
        onBack={() => { setPendingProviderJobId(null); setPendingSeekerRequestId(null); setActiveTab("home"); setScreen("dashboard"); feedback(); }}
        onProviderJobCompleted={() => { setActiveTab("home"); setScreen("dashboard"); feedback(); }}
        onIdentityRequired={(requestId) => { setPendingAcceptRequestId(requestId); setScreen("dashboard"); }}
        onStartVerification={() => { void startIdentityVerification(); }}
        initialProviderJobId={pendingProviderJobId}
        initialProviderJobs={initialProviderJobs}
        initialProviderRequests={initialProviderRequests}
        onProviderJobsUpdated={cacheProviderJobs}
        onProviderRequestsUpdated={cacheProviderRequests}
        onProviderJobOpened={() => { setPendingProviderJobId(null); }}
        pendingOfferRequestId={pendingProviderOfferRequestId}
        onPendingOfferReady={(requestId) => {
          if (pendingProviderOfferRequestId === requestId) {
            setPendingProviderOfferRequestId(null);
            setInitialProviderRequests(null);
            invalidateMarketplaceCache("providerRequests");
            activeIncomingRequestIdRef.current = null;
            setActiveIncomingRequestId(null);
            setPendingAcceptRequestId(null);
            setPendingIncomingPushId(null);
          }
        }}
      />}

      {screen === "provider-wallet" && mode === "provider" && roleSummary?.providerStatus === "ACTIVE" && (
        <ProviderWalletScreen onBack={() => { setActiveTab(walletReturnTab); setScreen("dashboard"); feedback(); }} />
      )}

      {screen === "dashboard" && account && activeTab === "home" && mode === "provider" && verified && roleSummary?.providerStatus === "ACTIVE" && (
        <ProviderHomeScreen
          verified={verified}
          onManageProfile={() => { setActiveTab("account"); setScreen("dashboard"); feedback(); }}
        />
      )}

      {screen === "dashboard" && account && activeTab === "home" && mode === "seeker" && <WelcomeScreen
        showAuthActions={false}
        profileComplete={profileComplete}
        canRequestSkill={canRequestSkill}
        accountPendingReview={identityAwaitingReview}
        onRequestSkill={(skillCategory) => {
          feedback();
          if (roleSummary?.seekerStatus !== "ACTIVE") {
            setActiveTab("account");
            setScreen("dashboard");
            setMessage("Activate your Customer role to request services. Your existing role remains unchanged.");
          } else if (profileComplete && verified) {
            void (async () => {
              const switched = await switchMarketplaceMode("seeker", { deferLocalMode: true });
              if (!switched) return;
              try {
                // Check the server snapshot before opening a fresh request form.
                // The one-active-request rule always takes precedence over a new skill.
                const requests = await apiRequest<SeekerRequest[]>("/marketplace/my-requests", {}, true);
                cacheSeekerRequests(requests);
                const activeStatuses = ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"];
                const activeRequest = requests.find((request) => request.status === "OPEN"
                  || (request.jobEngagement != null && activeStatuses.includes(request.jobEngagement.status ?? "")));
                if (activeRequest) {
                  setPendingWelcomeSkill(null);
                  void persistPendingWelcomeSkill(null).catch(() => undefined);
                  setPendingSeekerRequestId(activeRequest.id);
                } else {
                  setPendingSeekerRequestId(null);
                  if (skillCategory) setPendingWelcomeSkill(skillCategory);
                }
                setMode("seeker");
                setActiveTab("home");
                setScreen("seeker-request", { preserveCurrent: true });
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not prepare your Customer workspace. Please try again.");
              }
            })();
          } else {
            setScreen("onboarding");
          }
        }}
        onSignIn={() => {}}
        onSignUp={() => {}}
        onGoogle={() => {}}

      />}

          {screen === "dashboard" && account && activeTab === "activities" && (
            (mode === "provider" && roleSummary?.providerStatus === "ACTIVE")
              ? <JobActivitiesScreen mode="provider" refreshKey={activitiesRefreshKey} onOpenJob={(requestId) => {
                  setSelectedActivityRequestId(requestId);
                  setScreen("request-details", { preserveCurrent: true });
                  feedback();
                }} />
              : (mode === "seeker" && roleSummary?.seekerStatus === "ACTIVE")
                ? <JobActivitiesScreen mode="seeker" refreshKey={activitiesRefreshKey} onOpenJob={(requestId) => {
                    setSelectedActivityRequestId(requestId);
                    setMode("seeker");
                    setScreen("request-details", { preserveCurrent: true });
                    feedback();
                  }} />
                : <View style={s.form}>
                    <Text style={s.formTitle}>Activities</Text>
                    <Text style={s.subtitle}>Activate a marketplace role to view your jobs here.</Text>
                  </View>
          )}

          {screen === "request-details" && account && <RequestDetailsScreen
            mode={mode}
            requestId={selectedActivityRequestId}
            onBack={() => {
              setSelectedActivityRequestId(null);
              setActiveTab("activities");
              setScreen("dashboard", { preserveCurrent: true });
              feedback();
            }}
          />}

          {screen === "dashboard" && account && activeTab === "notifications" && <View style={s.notificationScreen}>
            <View style={s.notificationPageHeader}>
              <Text style={s.kicker}>YOUR ACTIVITY</Text>
              <View style={s.notificationPageTitleRow}>
                <Text style={s.notificationPageTitle}>Notifications</Text>
                {unreadNotificationCount > 0 && (
                  <View style={s.notificationUnreadCount}>
                    <Text style={s.notificationUnreadCountText}>{unreadNotificationCount} unread</Text>
                  </View>
                )}
              </View>
              <Text style={s.notificationPageSubtitle}>Important updates about your services and account.</Text>
              <View style={s.notificationControls}>
                <View style={s.notificationFilters}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: notificationFilter === "all" }}
                    onPress={() => setNotificationFilter("all")}
                    style={[s.notificationFilter, notificationFilter === "all" && s.notificationFilterActive]}
                  >
                    <Text style={[s.notificationFilterText, notificationFilter === "all" && s.notificationFilterTextActive]}>All</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: notificationFilter === "unread" }}
                    onPress={() => setNotificationFilter("unread")}
                    style={[s.notificationFilter, notificationFilter === "unread" && s.notificationFilterActive]}
                  >
                    <Text style={[s.notificationFilterText, notificationFilter === "unread" && s.notificationFilterTextActive]}>
                      Unread{unreadNotificationCount > 0 ? ` · ${unreadNotificationCount}` : ""}
                    </Text>
                  </Pressable>
                </View>
                {unreadNotificationCount > 0 && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Mark all notifications as read"
                    onPress={() => {
                      const unreadItems = notifications.filter((item) => !item.readAt);
                      const readAt = new Date().toISOString();
                      void Promise.all(unreadItems.map((item) => markNotificationRead(item.id))).then(() => {
                        setNotifications((current) => current.map((item) => item.readAt ? item : { ...item, readAt }));
                      }).catch((e) => {
                        setError(e instanceof Error ? e.message : "Could not update notifications.");
                        void loadNotifications();
                      });
                    }}
                    hitSlop={8}
                  >
                    <Text style={s.notificationMarkAll}>Mark all read</Text>
                  </Pressable>
                )}
              </View>
            </View>

            {notificationsLoading && <View style={s.notificationLoading}><ContentLoader variant="compact" rows={3} /></View>}

            {!notificationsLoading && notifications.length === 0 && (
              <View style={s.notificationEmptyState}>
                <View style={s.notificationEmptyIcon}><Text style={s.notificationEmptyGlyph}>♧</Text></View>
                <Text style={s.notificationEmptyTitle}>You're all caught up</Text>
                <Text style={s.notificationEmptyText}>New updates will appear here.</Text>
              </View>
            )}

            {!notificationsLoading && notifications.length > 0 && visibleNotifications.length === 0 && (
              <View style={s.notificationEmptyState}>
                <View style={s.notificationEmptyIcon}><Text style={s.notificationEmptyGlyph}>✓</Text></View>
                <Text style={s.notificationEmptyTitle}>Nothing unread</Text>
                <Text style={s.notificationEmptyText}>You've read all your notifications.</Text>
              </View>
            )}

            {!notificationsLoading && notificationGroups.map((group) => (
              <View key={group.title} style={s.notificationGroup}>
                <View style={s.notificationGroupHeading}>
                  <Text style={s.notificationGroupLabel}>{group.title}</Text>
                  <View style={s.notificationGroupRule} />
                </View>
                {group.items.map((item) => {
                  const category = getNotificationCategory(item);
                  const icon = category === "identity" ? "✓" : category === "service" ? "↗" : "♧";
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.title}. ${item.body}`}
                      onPress={() => {
                        if (item.readAt) return;
                        setNotifications((current) => current.map((entry) => entry.id === item.id
                          ? { ...entry, readAt: new Date().toISOString() }
                          : entry));
                        void markNotificationRead(item.id).catch((e) => {
                          setError(e instanceof Error ? e.message : "Could not update notification.");
                          void loadNotifications();
                        });
                      }}
                      style={[s.notificationItem, !item.readAt && s.notificationItemUnread]}
                    >
                      <View style={[
                        s.notificationItemIcon,
                        category === "identity" ? s.notificationIconIdentity : category === "service" ? s.notificationIconService : s.notificationIconAccount,
                      ]}>
                        <Text style={[
                          s.notificationItemGlyph,
                          category === "identity" ? s.notificationGlyphIdentity : category === "service" ? s.notificationGlyphService : s.notificationGlyphAccount,
                        ]}>{icon}</Text>
                      </View>
                      <View style={s.notificationItemContent}>
                        <View style={s.notificationItemHeading}>
                          <Text style={s.notificationItemTitle}>{item.title}</Text>
                          <Text style={s.notificationItemTime}>{getNotificationTimeLabel(item.createdAt)}</Text>
                        </View>
                        <Text style={s.notificationItemBody}>{item.body}</Text>
                      </View>
                      <View style={[s.notificationItemDot, item.readAt && s.notificationItemDotHidden]} />
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>}

          {screen === "dashboard" && account && activeTab === "account" && <ProfileScreen
              email={account.email}
              emailVerified={account.emailVerified}
              googleLinked={account.googleLinked}
              mode={mode}
              providerStatus={roleSummary?.providerStatus ?? account.providerRoleStatus}
              seekerStatus={roleSummary?.seekerStatus ?? account.seekerRoleStatus}
              onModeChange={async (nextMode) => {
                const switched = await switchMarketplaceMode(nextMode);
                if (!switched) return false;
                setActiveTab("home");
                setScreen("dashboard");
                feedback();
                return true;
              }}
              onConnectGoogle={() => { void connectGoogle(); }}
              onSignOut={() => { void logout(); }}
              onBeginDeleteProfile={() => { setDeleteConfirmation(""); setShowDeleteConfirmation(true); setError(""); setMessage(""); }}
              showDeleteConfirmation={showDeleteConfirmation}
              deleteConfirmation={deleteConfirmation}
              onDeleteConfirmationChange={setDeleteConfirmation}
              onCancelDeleteProfile={() => { setDeleteConfirmation(""); setShowDeleteConfirmation(false); }}
              onConfirmDeleteProfile={() => { void deleteProfile(); }}
              busy={busy}
              onStartVerification={() => { void startIdentityVerification(); }}
              onOpenWallet={() => { setWalletReturnTab("account"); setScreen("provider-wallet"); feedback(); }}
            />}

          {message ? <View accessibilityRole="status" accessibilityLiveRegion="polite" style={s.successNotice}><Text style={s.successText}>{message}</Text></View> : null}
          {error ? <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={s.errorNotice}><Text style={s.errorText}>{error}</Text></View> : null}
          {busy ? <ActivityIndicator color={C.primary} style={s.loader} /> : null}
          </View>
        </ScreenContentContainer>
      </KeyboardAvoidingView>
      {account && screen !== "onboarding" && <View style={s.bottomTabBar}>
        <BottomTab label="Home" icon="house" selected={activeTab === "home"} onPress={() => { void navigateHome(); }} />
        <BottomTab label="Activities" icon="clipboard-list" selected={activeTab === "activities"} onPress={() => { setActivitiesRefreshKey((key) => key + 1); setActiveTab("activities"); setScreen("dashboard", { preserveCurrent: true }); feedback(); }} />
        <BottomTab label="Notifications" icon="bell-ring" selected={activeTab === "notifications"} unreadCount={unreadNotificationCount} onPress={() => { setActiveTab("notifications"); setScreen("dashboard", { preserveCurrent: true }); feedback(); }} />
        <BottomTab label="Profile" icon="user-round" selected={activeTab === "account"} onPress={() => { setActiveTab("account");  setScreen("dashboard", { preserveCurrent: true }); feedback(); }} />
      </View>}
      <IncomingRequestScreen
        platformHeader={platformHeader}
        requestId={activeIncomingRequestId}
        onClose={() => {
          if (activeIncomingRequestId) dismissedIncomingRequestIds.current.add(activeIncomingRequestId);
          activeIncomingRequestIdRef.current = null;
          setActiveIncomingRequestId(null);
          setPendingAcceptRequestId(null);
          setPendingIncomingPushId(null);
          setActiveTab("home");
          setMode("provider");
          setScreen("dashboard");
        }}
        onExpired={(requestId) => {
          dismissedIncomingRequestIds.current.add(requestId);
          activeIncomingRequestIdRef.current = null;
          setActiveIncomingRequestId(null);
          setPendingAcceptRequestId(null);
          setPendingIncomingPushId(null);
          setActiveTab("home");
          setMode("provider");
          setScreen("dashboard");
        }}
        onUnavailable={(requestId) => {
          dismissedIncomingRequestIds.current.add(requestId);
          activeIncomingRequestIdRef.current = null;
          setActiveIncomingRequestId(null);
          setPendingAcceptRequestId(null);
          setPendingIncomingPushId(null);
          setActiveTab("home");
          setMode("provider");
          setScreen("dashboard");
        }}
        onAccepted={async (requestId) => {
          await prepareAcceptedProviderOffer(requestId);
          setMessage("Your offer has been sent and is awaiting the Customer's approval.");
        }}
      />
      {connectionIssue && !startupChecking && !activeIncomingRequestId && (
        <View pointerEvents="auto" style={[StyleSheet.absoluteFill, { zIndex: 2000, elevation: 2000 }]}>
          <ErrorScreen
            variant={connectionIssue.kind === "offline" ? "offline" : "connection"}
            onRetry={retryApiConnection}
            retrying={connectionRetrying}
          />
        </View>
      )}
      {Platform.OS === "web" && startupChecking && <View pointerEvents="auto" style={s.startupOverlay}>
        <SafeAreaView style={s.startupScreen}>
          <StatusBar barStyle="dark-content" />
          <Image
            source={require("./assets/branding/anyskill-logo.png")}
            style={s.startupLogo}
            resizeMode="contain"
            accessibilityLabel="AnySkill logo"
          />
          <StartupLoader />
        </SafeAreaView>
      </View>}
      </>
      </RenderErrorBoundary>
      </SafeAreaView>
    </SafeAreaProvider>
  );

  if (Platform.OS === "web") return renderAppShell();

  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={() => {
        if (navigationRef.getCurrentRoute()?.name !== screen) {
          navigationRef.resetRoot({ index: 0, routes: [{ name: screen }] });
        }
        setNavigationReady(true);
      }}
      onStateChange={() => {
        const routeName = navigationRef.getCurrentRoute()?.name as Screen | undefined;
        if (routeName && routeName !== screen) setScreenState(routeName);
      }}
    >
      <RootStack.Navigator
        initialRouteName="startup"
        screenOptions={{
          headerShown: false,
          animation: "slide_from_right",
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
          contentStyle: { backgroundColor: "#FFFFFF" },
        }}
      >
        {SCREEN_ROUTES.map((routeName) => (
          <RootStack.Screen name={routeName} key={routeName}>
            {() => <FocusedNativeRoute>{renderAppShell()}</FocusedNativeRoute>}
          </RootStack.Screen>
        ))}
      </RootStack.Navigator>
    </NavigationContainer>
  );
}

type BottomTabIconName = "house" | "clipboard-list" | "bell-ring" | "user-round";

function BottomTabIcon(p: { name: BottomTabIconName; selected: boolean }) {
  const stroke = p.selected ? C.primary : C.muted;
  const line = { borderColor: stroke, borderWidth: p.selected ? 2.2 : 1.8 } as const;
  return <View style={s.bottomTabIconFrame} accessibilityElementsHidden>
    {p.name === "house" && <View style={s.navHouse}>
      <View style={[s.navHouseRoofLeft, { backgroundColor: stroke }]} />
      <View style={[s.navHouseRoofRight, { backgroundColor: stroke }]} />
      <View style={[s.navHouseWallLeft, { backgroundColor: stroke }]} />
      <View style={[s.navHouseWallRight, { backgroundColor: stroke }]} />
      <View style={[s.navHouseBase, { backgroundColor: stroke }]} />
      <View style={[s.navHouseDoorTop, { backgroundColor: stroke }]} />
      <View style={[s.navHouseDoorLeft, { backgroundColor: stroke }]} />
      <View style={[s.navHouseDoorRight, { backgroundColor: stroke }]} />
    </View>}
    {p.name === "clipboard-list" && <View style={[s.navClipboard, line, p.selected && s.navClipboardSelected]}>
      <View style={[s.navClipboardClip, line, p.selected && s.navClipboardClipSelected]} />
      {[0, 1, 2].map((item) => <View key={item} style={[s.navClipboardRow, { backgroundColor: stroke }]} />)}
    </View>}
    {p.name === "bell-ring" && <View style={s.navBell}>
      <View style={[s.navBellDome, line, p.selected && s.navBellDomeSelected]} />
      <View style={[s.navBellBase, { backgroundColor: stroke }]} />
      <View style={[s.navBellClapper, { backgroundColor: stroke }]} />
      <View style={[s.navBellLeftRing, { backgroundColor: stroke }]} />
      <View style={[s.navBellRightRing, { backgroundColor: stroke }]} />
    </View>}
    {p.name === "user-round" && <View style={s.navUser}>
      <View style={[s.navUserHead, line, p.selected && s.navUserHeadSelected]} />
      <View style={[s.navUserShoulders, line, p.selected && s.navUserShouldersSelected]} />
    </View>}
  </View>;
}
function BottomTab(p: { label: string; icon: BottomTabIconName; selected: boolean; onPress: () => void; unreadCount?: number }) {
  const badgeLabel = p.unreadCount ? `, ${p.unreadCount} unread notifications` : "";
  return <Pressable accessibilityRole="button" accessibilityLabel={`${p.label}${badgeLabel}`} accessibilityState={{ selected: p.selected }} onPress={p.onPress} style={s.bottomTab}>
    <View style={s.bottomTabIconWrap}>
      <BottomTabIcon name={p.icon} selected={p.selected} />
      {Boolean(p.unreadCount) && <View style={s.notificationBadge}>
        <Text style={s.notificationBadgeText}>{p.unreadCount! > 9 ? "9+" : p.unreadCount}</Text>
      </View>}
    </View>
    <Text style={[s.bottomTabLabel, p.selected && s.bottomTabLabelSelected]}>{p.label}</Text>
  </Pressable>;
}

function formatStatus(status: string) {
  return status.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function Field(p: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder: string;
  secureTextEntry?: boolean; keyboardType?: "default" | "email-address" | "phone-pad";
  textContentType?: "password" | "newPassword" | "emailAddress"; autoComplete?: "current-password" | "new-password" | "email";
}) {
  return <View style={s.field}>
    <Text style={s.fieldLabel}>{p.label}</Text>
    <TextInput accessibilityLabel={p.label} value={p.value} onChangeText={p.onChangeText} placeholder={p.placeholder}
      placeholderTextColor="#93A099" secureTextEntry={p.secureTextEntry}
      keyboardType={p.keyboardType ?? "default"} textContentType={p.textContentType} autoComplete={p.autoComplete} autoCapitalize="none" autoCorrect={false} style={s.input} />
  </View>;
}

function Primary(p: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={p.label} accessibilityState={{ disabled: Boolean(p.disabled) }} onPress={p.onPress} disabled={p.disabled} style={[s.primary, p.disabled && s.disabled]}>
    <Text style={s.primaryText}>{p.label}</Text>
  </Pressable>;
}
function Secondary(p: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={p.label} onPress={p.onPress} style={s.secondary}><Text style={s.secondaryText}>{p.label}</Text></Pressable>;
}
function TextButton(p: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={p.label} onPress={p.onPress} style={s.textButton}><Text style={s.textButtonText}>{p.label}</Text></Pressable>;
}
function ModeCard(p: { title: string; description: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityLabel={p.title} accessibilityHint={p.description} accessibilityState={{ selected: p.selected }} onPress={p.onPress} style={[s.modeCard, p.selected && s.modeCardSelected]}>
    <View style={s.modeCardTop}>
      <Text style={s.modeTitle}>{p.title}</Text>
      <View style={[s.radio, p.selected && s.radioSelected]} />
    </View>
    <Text style={s.modeDescription}>{p.description}</Text>
  </Pressable>;
}

const s = StyleSheet.create({
  flex: { flex: 1 }, safe: { flex: 1, backgroundColor: C.bg },
  startupScreen: { flex: 1, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  startupOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000, elevation: 1000, backgroundColor: "#FFFFFF" },
  startupLogo: { width: 280, height: 280 },
  startupSpinner: { width: 28, height: 28, marginTop: -4, borderWidth: 3, borderRadius: 14, borderColor: "#0077C8", borderTopColor: "transparent" },
  content: { flexGrow: 1, paddingHorizontal: 10, paddingTop: 0, paddingBottom: 32 },
  brandRow: { width: "100%", alignSelf: "stretch", flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 20, paddingTop: 14, paddingLeft: 12, paddingRight: 12 },
  providerHomeHeader: { backgroundColor: "#FFFFFF", marginBottom: 0 },
  seekerHomeHeader: { marginBottom: 4 },
  brandLogoWrap: { width: "auto", alignSelf: "flex-start", alignItems: "flex-start", justifyContent: "center" },
  brandLogo: { width: 52, height: 52 },
  headerAvatarWrap: { width: 46, height: 46, position: "relative", alignItems: "center", justifyContent: "center" },
  headerAvatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#EAF3FF", borderWidth: 2, borderColor: "#0066CC", alignItems: "center", justifyContent: "center", alignSelf: "flex-end", overflow: "hidden" },
  identityAvatarBadge: { position: "absolute", right: -1, bottom: -1, width: 19, height: 19, borderRadius: 10, borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center", zIndex: 2 },
  identityAvatarBadgeVerified: { backgroundColor: "#16845F" },
  identityAvatarBadgeUnverified: { backgroundColor: "#EF3340" },
  identityAvatarBadgeText: { color: "#FFFFFF", fontSize: 12, lineHeight: 14, fontWeight: "900", textAlign: "center" },
  headerAvatarImage: { width: "100%", height: "100%", borderRadius: 21 },
  headerAvatarText: { color: "#0B2545", fontSize: 16, fontWeight: "900" },
  googleDivider: { flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 18 },
  googleDividerLine: { flex: 1, height: 1, backgroundColor: C.border },
  googleDividerText: { color: C.muted, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  googleAuthButton: { minHeight: 53, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, borderWidth: 1, borderColor: C.border, borderRadius: 15, backgroundColor: C.surface, paddingHorizontal: 14, marginTop: 2 },
  googleAuthIcon: { width: 20, height: 20 },
  googleAuthText: { color: C.ink, fontSize: 13, fontWeight: "800" },
  hero: { marginTop: 4, marginBottom: 28, backgroundColor: "#123F32", borderRadius: 26, paddingHorizontal: 14, paddingTop: 20, paddingBottom: 20, overflow: "hidden" },
  heroPill: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.12)", marginBottom: 21 },
  heroDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#9EE2BD" },
  heroPillText: { color: "#CDEBDD", fontSize: 9, fontWeight: "800", letterSpacing: 1.05 },
  kicker: { color: C.primary, fontSize: 10, fontWeight: "800", letterSpacing: 1.5, marginBottom: 12 },
  heading: { color: "#FFFFFF", fontSize: 34, lineHeight: 40, fontWeight: "900", letterSpacing: -1.15 },
  heroSubtitle: { color: "#D8E8DF", fontSize: 14, lineHeight: 22, marginTop: 13, maxWidth: 300 },
  heroFoot: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 22, paddingTop: 15, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.18)" },
  heroFootText: { color: "#D3E9DD", fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
  heroFootDivider: { color: "#85B69D", fontSize: 14 },
  sectionHeadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 3 },
  optional: { color: C.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.8 },
  profileContentSkeleton: { gap: 13, paddingVertical: 8 },
  profileSkeletonHeading: { width: "68%", height: 23, borderRadius: 8, backgroundColor: "#E8EDF2", marginBottom: 5 },
  profileSkeletonLine: { width: "100%", height: 12, borderRadius: 6, backgroundColor: "#EEF1F4" },
  profileSkeletonLineShort: { width: "72%", height: 12, borderRadius: 6, backgroundColor: "#EEF1F4" },
  profileSkeletonBlock: { width: "100%", height: 76, borderRadius: 14, backgroundColor: "#E8EDF2", marginTop: 8 },
  loginForm: { width: "100%", flexGrow: 1, marginTop: 0, paddingHorizontal: 24, paddingTop: 28, paddingBottom: 24 },
  loginBrand: { alignItems: "flex-start", marginBottom: 34 },
  registerStep: { color: "#0866C6", fontSize: 10, fontWeight: "800", letterSpacing: 1.15, marginBottom: 13 },
  registerFieldHint: { color: "#B42318", fontSize: 12, lineHeight: 18, marginTop: 7 },
  loginLogo: { width: 58, height: 58, marginBottom: 15 },
  loginTitle: { color: "#172B45", fontSize: 27, lineHeight: 34, fontWeight: "900", letterSpacing: -0.8, textAlign: "left" },
  loginSubtitle: { color: "#64748B", fontSize: 14, lineHeight: 21, marginTop: 7, textAlign: "left" },
  loginField: { marginBottom: 20 },
  loginFieldLabel: { color: "#24364B", fontSize: 13, fontWeight: "700", marginBottom: 8 },
  loginPasswordLabelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  loginForgot: { color: "#0866C6", fontSize: 12, fontWeight: "700", marginBottom: 8 },
  loginInputWrap: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 13, backgroundColor: "#FFFFFF", paddingHorizontal: 15 },
  loginInputWrapFocused: { borderColor: "#0866C6", borderWidth: 1.6, backgroundColor: "#FBFDFF" },
  loginPasswordToggle: { minWidth: 42, minHeight: 44, alignItems: "center", justifyContent: "center", marginRight: -5, paddingHorizontal: 4 },
  loginPasswordToggleText: { color: "#0866C6", fontSize: 12, fontWeight: "800" },
  loginEmailIcon: { width: 19, height: 14, borderWidth: 1.6, borderColor: "#64748B", borderRadius: 3, marginRight: 0, position: "relative", overflow: "hidden" },
  loginEmailFoldLeft: { position: "absolute", width: 12, height: 1.5, backgroundColor: "#64748B", left: -1, top: 3, transform: [{ rotate: "35deg" }] },
  loginEmailFoldRight: { position: "absolute", width: 12, height: 1.5, backgroundColor: "#64748B", right: -1, top: 3, transform: [{ rotate: "-35deg" }] },
  loginLockIcon: { width: 19, height: 19, alignItems: "center", justifyContent: "flex-end" },
  loginLockShackle: { width: 10, height: 10, borderWidth: 1.6, borderColor: "#64748B", borderBottomWidth: 0, borderTopLeftRadius: 6, borderTopRightRadius: 6, marginBottom: -1 },
  loginLockBody: { width: 15, height: 11, borderRadius: 2.5, backgroundColor: "#64748B", alignItems: "center", justifyContent: "center" },
  loginLockKeyhole: { width: 2.5, height: 4, borderRadius: 2, backgroundColor: "#FFFFFF" },
  loginInput: { flex: 1, minWidth: 0, minHeight: 54, paddingVertical: 12, color: "#172B45", fontSize: 16 },
  loginPrimary: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, borderRadius: 12, backgroundColor: "#0866C6", marginTop: 2, paddingHorizontal: 16 },
  loginPrimaryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
  loginPrimaryArrow: { color: "#FFFFFF", fontSize: 19, fontWeight: "700" },
  loginDivider: { flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 24 },
  loginDividerLine: { flex: 1, height: 1, backgroundColor: "#D5DEE8" },
  loginDividerText: { color: "#64748B", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  loginGoogleButton: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 12, backgroundColor: "#FFFFFF", paddingHorizontal: 14 },
  loginGoogleText: { color: "#24364B", fontSize: 13, fontWeight: "700" },
  loginCreateRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 5, marginTop: 23 },
  loginMutedText: { color: "#64748B", fontSize: 13 },
  loginCreateLink: { color: "#0866C6", fontSize: 13, fontWeight: "800" },
  loginBack: { minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, paddingVertical: 12, marginTop: 2, borderRadius: 12, backgroundColor: "#F5F8FC", overflow: "hidden" },
  loginBackPressed: { backgroundColor: "#E8EFF7", transform: [{ scale: 0.985 }] },
  loginBackText: { color: "#42566F", fontSize: 13, fontWeight: "700" },
  formTitle: { color: C.ink, fontSize: 28, lineHeight: 34, fontWeight: "900", letterSpacing: -0.8 },
  subtitle: { color: C.muted, fontSize: 15, lineHeight: 23, marginTop: 12, marginBottom: 22 },
  sectionTitle: { color: C.ink, fontSize: 18, fontWeight: "800", marginBottom: 13, marginTop: 18 },
  modeList: { gap: 10, marginBottom: 14 }, modeCard: { backgroundColor: C.surface, borderColor: C.border, borderWidth: 1, borderRadius: 18, padding: 17, shadowColor: "#1D3528", shadowOpacity: 0.035, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
  modeCardSelected: { borderColor: C.primary, borderWidth: 1.7, padding: 16.3, backgroundColor: "#EFF7F1" },
  modeCardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  modeTitle: { color: C.ink, fontSize: 16, fontWeight: "800", letterSpacing: -0.2 }, modeDescription: { color: C.muted, fontSize: 13, lineHeight: 19, marginTop: 7 },
  radio: { width: 19, height: 19, borderRadius: 10, borderWidth: 1.5, borderColor: C.border }, radioSelected: { borderWidth: 6, borderColor: C.primary },
  form: { marginTop: 5, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 24, padding: 20, paddingTop: 23, shadowColor: "#173B2C", shadowOpacity: 0.045, shadowRadius: 14, shadowOffset: { width: 0, height: 5 }, elevation: 2 },
  field: { marginBottom: 17 }, fieldLabel: { color: C.ink, fontSize: 12, fontWeight: "800", marginBottom: 8, letterSpacing: 0.1 },
  otpField: { marginBottom: 17 },
  resendCodeButton: { alignItems: "center", justifyContent: "center", paddingVertical: 13, marginTop: 2 },
  resendCodeText: { color: C.primary, fontSize: 13, fontWeight: "800" },
  resendCodeDisabled: { color: C.muted, opacity: 0.65 },
  otpBoxes: { position: "relative", flexDirection: "row", justifyContent: "space-between", gap: 8, minHeight: 62 },
  otpBox: { flex: 1, height: 62, alignItems: "center", justifyContent: "center", borderWidth: 1.4, borderColor: C.border, borderRadius: 14, backgroundColor: "#FBFCFB" },
  otpBoxActive: { borderColor: C.primary, borderWidth: 2, backgroundColor: "#EFF7F1" },
  otpBoxFilled: { borderColor: C.primary, backgroundColor: "#F1F8F3" },
  otpDigit: { color: C.ink, fontSize: 25, fontWeight: "800", fontVariant: ["tabular-nums"] },
  otpInputOverlay: { ...StyleSheet.absoluteFill, width: "100%", height: "100%", opacity: 0, color: "transparent", backgroundColor: "transparent" },
  input: { minHeight: 54, borderWidth: 1, borderColor: C.border, borderRadius: 14, paddingHorizontal: 15, color: C.ink, backgroundColor: "#FBFCFB", fontSize: 16 },
  helper: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 7, marginBottom: 14 },
  primary: { minHeight: 55, borderRadius: 15, backgroundColor: C.primary, alignItems: "center", justifyContent: "center", marginTop: 9, paddingHorizontal: 18, shadowColor: "#124331", shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  primaryText: { color: "#FFF", fontSize: 14, fontWeight: "900", letterSpacing: 0.1 }, disabled: { opacity: 0.45, shadowOpacity: 0 },
  secondary: { minHeight: 53, borderRadius: 15, borderWidth: 1, borderColor: C.border, alignItems: "center", justifyContent: "center", marginTop: 10, backgroundColor: C.surface, paddingHorizontal: 12 },
  secondaryText: { color: C.primary, fontSize: 13, fontWeight: "800" }, textButton: { alignItems: "center", paddingVertical: 15 },
  textButtonText: { color: C.muted, fontSize: 13, fontWeight: "700" },
  notice: { backgroundColor: C.warning, borderRadius: 14, padding: 15, marginVertical: 14 },
  noticeTitle: { color: C.warningInk, fontSize: 13, fontWeight: "800", marginBottom: 5 }, noticeText: { color: C.warningInk, fontSize: 12, lineHeight: 18 },
  successNotice: { backgroundColor: C.soft, borderRadius: 14, padding: 15, marginVertical: 12 },
  successTitle: { color: C.primary, fontSize: 13, fontWeight: "800", marginBottom: 5 }, successText: { color: C.ink, fontSize: 12, lineHeight: 18 },
  errorNotice: { backgroundColor: "#FCE9E9", borderRadius: 12, padding: 13, marginTop: 14 }, errorText: { color: C.danger, fontSize: 12, lineHeight: 18 },
  statusCard: { backgroundColor: C.surface, borderColor: C.border, borderWidth: 1, borderRadius: 16, padding: 17, marginBottom: 10 },
  notificationScreen: { marginTop: 0, marginHorizontal: -20, paddingBottom: 18 },
  notificationPageHeader: { backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.border, paddingHorizontal: 20, paddingTop: 17, paddingBottom: 17 },
  notificationPageTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  notificationPageTitle: { color: C.ink, fontSize: 27, lineHeight: 32, fontWeight: "900", letterSpacing: -0.7 },
  notificationUnreadCount: { backgroundColor: "#EDF8F1", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  notificationUnreadCountText: { color: C.primary, fontSize: 11, fontWeight: "800" },
  notificationPageSubtitle: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 7 },
  notificationControls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 17 },
  notificationFilters: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#F1F5F2", borderRadius: 12, padding: 4 },
  notificationFilter: { borderRadius: 9, paddingHorizontal: 14, paddingVertical: 8 },
  notificationFilterActive: { backgroundColor: C.surface, shadowColor: "#17231E", shadowOpacity: 0.07, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  notificationFilterText: { color: C.muted, fontSize: 11, fontWeight: "700" },
  notificationFilterTextActive: { color: C.ink, fontWeight: "800" },
  notificationMarkAll: { color: C.primary, fontSize: 11, fontWeight: "800" },
  notificationLoading: { paddingHorizontal: 16, paddingTop: 14 },
  notificationGroup: { paddingHorizontal: 16, paddingTop: 17 },
  notificationGroupHeading: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 3, marginBottom: 10 },
  notificationGroupLabel: { color: C.muted, fontSize: 10, fontWeight: "900", letterSpacing: 1.1, textTransform: "uppercase" },
  notificationGroupRule: { flex: 1, height: 1, backgroundColor: C.border },
  notificationItem: { flexDirection: "row", alignItems: "flex-start", gap: 11, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 15, padding: 12, marginBottom: 9, shadowColor: "#193426", shadowOpacity: 0.025, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  notificationItemUnread: { backgroundColor: "#FBFEFC", borderColor: "#CFE8D8" },
  notificationItemIcon: { width: 39, height: 39, borderRadius: 12, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  notificationIconService: { backgroundColor: "#EDF8F1" },
  notificationIconIdentity: { backgroundColor: "#EAF2FF" },
  notificationIconAccount: { backgroundColor: "#FFF5E5" },
  notificationItemGlyph: { fontSize: 18, fontWeight: "800" },
  notificationGlyphService: { color: "#16834B" },
  notificationGlyphIdentity: { color: "#3974C6" },
  notificationGlyphAccount: { color: "#A86A16" },
  notificationItemContent: { flex: 1, minWidth: 0 },
  notificationItemHeading: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 7 },
  notificationItemTitle: { color: C.ink, fontSize: 12, lineHeight: 17, fontWeight: "900", flex: 1 },
  notificationItemTime: { color: "#89958E", fontSize: 9, marginTop: 2 },
  notificationItemBody: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 5 },
  notificationItemDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#1B9A58", marginTop: 5, flexShrink: 0 },
  notificationItemDotHidden: { opacity: 0 },
  notificationEmptyState: { alignItems: "center", justifyContent: "center", backgroundColor: "#F8FAF8", borderWidth: 1, borderColor: C.border, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 34, marginHorizontal: 16, marginTop: 18 },
  notificationEmptyIcon: { width: 54, height: 54, borderRadius: 18, backgroundColor: "#EDF8F1", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  notificationEmptyGlyph: { color: C.primary, fontSize: 25, fontWeight: "800" },
  notificationEmptyTitle: { color: C.ink, fontSize: 15, fontWeight: "900", marginBottom: 7 },
  notificationEmptyText: { color: C.muted, fontSize: 12, lineHeight: 19, textAlign: "center" },
  notificationCard: { backgroundColor: C.surface, borderColor: C.border, borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 10 },
  deleteAccountSection: { marginTop: 24, paddingTop: 20, borderTopWidth: 1, borderTopColor: "#F0DADA" },
  deleteAccountTitle: { color: C.danger, fontSize: 15, fontWeight: "900", marginBottom: 7 },
  deleteAccountText: { color: C.muted, fontSize: 12, lineHeight: 18, marginBottom: 10 },
  deleteConfirmPanel: { marginTop: 12, padding: 14, borderWidth: 1, borderColor: "#E8CACA", borderRadius: 14, backgroundColor: "#FFF8F8" },
  notificationUnread: { borderColor: C.primary, backgroundColor: "#F4FAF6" },
  notificationHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  notificationTitle: { color: C.ink, fontSize: 14, fontWeight: "900", flex: 1 },
  notificationBody: { color: C.muted, fontSize: 13, lineHeight: 20, marginTop: 8 },
  notificationDate: { color: C.muted, fontSize: 10, marginTop: 10 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.primary },
  statusLabel: { color: C.muted, fontSize: 10, fontWeight: "800", letterSpacing: 1.1 },
  statusValue: { color: C.ink, fontSize: 16, fontWeight: "800", marginTop: 5, marginBottom: 14 },
  divider: { height: 1, backgroundColor: C.border, marginVertical: 8 }, loader: { marginTop: 15 },
  emptyState: { alignItems: "center", justifyContent: "center", backgroundColor: "#F8FAF8", borderWidth: 1, borderColor: C.border, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 34, marginTop: 8, marginBottom: 12 },
  emptyStateIcon: { color: C.primary, fontSize: 32, marginBottom: 12 }, emptyStateTitle: { color: C.ink, fontSize: 16, fontWeight: "900", marginBottom: 7 },
  emptyStateText: { color: C.muted, fontSize: 12, lineHeight: 19, textAlign: "center" },
  bottomTabBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-around", backgroundColor: C.surface, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 9, paddingBottom: Platform.OS === "ios" ? 20 : 10, paddingHorizontal: 5 },
  bottomTab: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", gap: 3 },
  bottomTabIconWrap: { width: 34, height: 28, alignItems: "center", justifyContent: "center", position: "relative" },
  notificationBadge: { position: "absolute", top: -3, right: -1, width: 18, height: 18, minWidth: 18, paddingHorizontal: 0, borderRadius: 9, backgroundColor: "#E53935", borderWidth: 1.5, borderColor: C.surface, alignItems: "center", justifyContent: "center", zIndex: 2 },
  notificationBadgeText: { color: "#FFFFFF", fontSize: 9, lineHeight: 11, fontWeight: "900", textAlign: "center", fontVariant: ["tabular-nums"] },
  bottomTabIconFrame: { width: 25, height: 25, alignItems: "center", justifyContent: "center" },
  navHouse: { width: 22, height: 22, alignItems: "center", justifyContent: "flex-end" },
  navHouseRoofLeft: { position: "absolute", top: 6, left: 0, width: 14, height: 2, borderRadius: 1, transform: [{ rotate: "-40deg" }] },
  navHouseRoofRight: { position: "absolute", top: 6, right: 0, width: 14, height: 2, borderRadius: 1, transform: [{ rotate: "40deg" }] },
  navHouseWallLeft: { position: "absolute", left: 2, bottom: 1, width: 2, height: 12, borderRadius: 1 },
  navHouseWallRight: { position: "absolute", right: 2, bottom: 1, width: 2, height: 12, borderRadius: 1 },
  navHouseBase: { position: "absolute", bottom: 0, left: 2, width: 18, height: 2, borderRadius: 1 },
  navHouseDoorTop: { position: "absolute", bottom: 8, left: 9, width: 4, height: 1.8, borderTopLeftRadius: 1, borderTopRightRadius: 1 },
  navHouseDoorLeft: { position: "absolute", bottom: 1, left: 9, width: 1.8, height: 8, borderTopLeftRadius: 1 },
  navHouseDoorRight: { position: "absolute", bottom: 1, right: 9, width: 1.8, height: 8, borderTopRightRadius: 1 },
  navClipboard: { width: 16, height: 19, borderRadius: 3, alignItems: "center", justifyContent: "center", gap: 3, paddingTop: 3 },
  navClipboardSelected: { backgroundColor: C.soft },
  navClipboardClip: { position: "absolute", top: -3, width: 8, height: 5, borderRadius: 2, backgroundColor: C.surface },
  navClipboardClipSelected: { backgroundColor: C.soft },
  navClipboardRow: { width: 8, height: 1.5, borderRadius: 1 },
  navBell: { width: 23, height: 23, alignItems: "center", justifyContent: "flex-end" },
  navBellDome: { position: "absolute", top: 4, width: 15, height: 13, borderTopLeftRadius: 9, borderTopRightRadius: 9, borderBottomWidth: 0 },
  navBellDomeSelected: { backgroundColor: C.soft },
  navBellBase: { width: 19, height: 2, borderRadius: 2, marginBottom: 4 },
  navBellClapper: { position: "absolute", bottom: 0, width: 4, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  navBellLeftRing: { position: "absolute", top: 7, left: 0, width: 2, height: 5, borderRadius: 2, transform: [{ rotate: "20deg" }] },
  navBellRightRing: { position: "absolute", top: 7, right: 0, width: 2, height: 5, borderRadius: 2, transform: [{ rotate: "-20deg" }] },
  navUser: { width: 22, height: 22, alignItems: "center", justifyContent: "flex-end" },
  navUserHead: { position: "absolute", top: 1, width: 8, height: 8, borderRadius: 5 },
  navUserHeadSelected: { backgroundColor: C.soft },
  navUserShoulders: { position: "absolute", bottom: 1, width: 19, height: 10, borderTopLeftRadius: 11, borderTopRightRadius: 11, borderBottomWidth: 0 },
  navUserShouldersSelected: { backgroundColor: C.soft },
  bottomTabLabel: { color: C.muted, fontSize: 10, fontWeight: "700" }, bottomTabLabelSelected: { color: C.primary, fontWeight: "900" },
  footer: { color: C.muted, fontSize: 11, textAlign: "center", marginTop: 24, letterSpacing: 0.15 },
});