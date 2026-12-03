import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) throw new Error("Usage: node scripts/check-expo-config.mjs <expo-config.json>");
const config = JSON.parse(readFileSync(file, "utf8"));
const errors = [];
const check = (condition, message) => { if (!condition) errors.push(message); };
const mobileEntry = readFileSync(new URL("../apps/mobile/App.tsx", import.meta.url), "utf8");
const apiMarketplace = readFileSync(new URL("../apps/api/src/marketplace/marketplace.service.ts", import.meta.url), "utf8");
const plugin = (name) => (config.plugins ?? []).find((entry) => (Array.isArray(entry) ? entry[0] : entry) === name);
const options = (name) => { const entry = plugin(name); return Array.isArray(entry) ? entry[1] ?? {} : {}; };

check(config.android?.package === "com.anyskill.mobile", "Android package must be com.anyskill.mobile.");
check(config.ios?.bundleIdentifier === "com.anyskill.mobile", "iOS bundle identifier must be com.anyskill.mobile.");
check(config.extra?.eas?.projectId === "e23992c5-708d-42fa-90c2-fcde9017e38e", "EAS project ID changed or is missing.");
check(Array.isArray(config.scheme) && config.scheme.includes("anyskill") && config.scheme.includes("com.anyskill.mobile"), "Both AnySkill deep-link schemes must be registered.");

const location = options("expo-location");
check(Boolean(plugin("expo-location")), "expo-location config plugin is missing.");
check(location.isAndroidBackgroundLocationEnabled === true, "Android background location must be enabled.");
check(location.isAndroidForegroundServiceEnabled === true, "Android foreground location service must be enabled.");
check(location.isIosBackgroundLocationEnabled === true, "iOS background location must be enabled.");

const notifications = options("expo-notifications");
check(Boolean(plugin("expo-notifications")), "expo-notifications config plugin is missing.");
check(notifications.defaultChannel === "incoming_requests", "Incoming request notification channel must be incoming_requests.");
check((config.plugins ?? []).includes("./plugins/withIncomingRequestFullScreen"), "Native full-screen incoming-request config plugin is missing.");
const nativePushService = readFileSync(new URL("../apps/mobile/plugins/AnySkillFirebaseMessagingService.kt", import.meta.url), "utf8");
const nativePushPlugin = readFileSync(new URL("../apps/mobile/plugins/withIncomingRequestFullScreen.js", import.meta.url), "utf8");
check(nativePushService.includes(".setFullScreenIntent(") && nativePushService.includes("pendingIntent.takeIf") && nativePushService.includes("manager.canUseFullScreenIntent()"), "Native FCM service must request a full-screen incoming-request intent and respect Android full-screen permission.");
check(nativePushService.includes('data["type"] != "MATCHED_REQUEST"'), "Native FCM service must scope full-screen handling to matched requests.");
check(apiMarketplace.includes("requestTitle: notification.title") && apiMarketplace.includes("requestBody: notification.body"), "Android matched-request data must avoid Expo auto-present title/message keys.");
check(apiMarketplace.includes('device.platform.toLowerCase() === "android"'), "Only Android matched-request pushes may use the data-only native presentation.");
check(nativePushPlugin.includes("USE_FULL_SCREEN_INTENT"), "Android manifest plugin must declare USE_FULL_SCREEN_INTENT.");
check(nativePushPlugin.includes('require("expo/config-plugins")'), "Native config plugin must resolve Expo config plugins from the Expo package entrypoint.");
check(mobileEntry.includes("incoming-request"), "App must route native incoming-request deep links.");
const welcomeNativeMap = readFileSync(new URL("../apps/mobile/src/WelcomeMap.native.tsx", import.meta.url), "utf8");
const pinNativeMap = readFileSync(new URL("../apps/mobile/src/MapPinPicker.native.tsx", import.meta.url), "utf8");
check(welcomeNativeMap.includes("provider={PROVIDER_GOOGLE}"), "Welcome map must explicitly use Google Maps on native platforms.");
check(pinNativeMap.includes("provider={PROVIDER_GOOGLE}"), "Location and route map must explicitly use Google Maps on native platforms.");
check(mobileEntry.includes('setNotificationChannelAsync("incoming_requests"'), "Android app code must create the incoming_requests channel.");
check(apiMarketplace.includes('channelId: type === "MATCHED_REQUEST" ? "incoming_requests" : "default"'), "iOS and non-matched pushes must retain their existing notification channels.");
check(Array.isArray(notifications.sounds) && notifications.sounds.includes("./assets/sounds/incoming_request.wav"), "Incoming request notification sound is not registered.");

check(Boolean(plugin("expo-maps")), "expo-maps config plugin is missing.");
const google = options("@react-native-google-signin/google-signin");
check(Boolean(plugin("@react-native-google-signin/google-signin")), "Native Google Sign-In plugin is missing.");
check(google.iosUrlScheme === "com.googleusercontent.apps.356835014396-hgvis5qutdonmvvklj0fh9jseuk75fuf", "Native Google Sign-In iOS URL scheme changed.");

const deploymentWarnings = [];
if (!config.android?.googleServicesFile) {
  deploymentWarnings.push("Android FCM is not configured in the resolved app config (android.googleServicesFile is missing).");
}
if (!config.android?.config?.googleMaps?.apiKey) {
  deploymentWarnings.push("Android Google Maps SDK key is missing; native map tiles may not render on Android.");
}
if (!config.ios?.config?.googleMapsApiKey) {
  deploymentWarnings.push("iOS Google Maps SDK key is missing; native Google Maps tiles may fail to render on iOS.");
}

if (errors.length) {
  console.error("Native Expo configuration check failed:");
  for (const error of errors) console.error("- " + error);
  process.exitCode = 1;
} else {
  console.log("Native Expo configuration verified: package IDs, EAS, location, notifications, maps plugin and Google Sign-In.");
  for (const warning of deploymentWarnings) console.warn("EXTERNAL CONFIG REQUIRED: " + warning);
}
