const fs = require("node:fs");
const path = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
} = require("expo/config-plugins");

const SERVICE_NAME = "com.anyskill.mobile.AnySkillFirebaseMessagingService";
const EXPO_SERVICE_NAME = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
const FIREBASE_BASE_SERVICE_NAME = "com.google.firebase.messaging.FirebaseMessagingService";

function withIncomingRequestManifest(config) {
  return withAndroidManifest(config, (config) => {
    const androidManifest = config.modResults;
    const manifest = androidManifest.manifest;
    manifest.$["xmlns:tools"] = manifest.$["xmlns:tools"] || "http://schemas.android.com/tools";

    const permissions = manifest["uses-permission"] || (manifest["uses-permission"] = []);
    if (!permissions.some((item) => item.$?.["android:name"] === "android.permission.USE_FULL_SCREEN_INTENT")) {
      permissions.push({ $: { "android:name": "android.permission.USE_FULL_SCREEN_INTENT" } });
    }

    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
    const services = application.service || (application.service = []);

    // Expo's service and Firebase's library fallback service must not both be
    // registered: AnySkill's subclass is the sole MESSAGING_EVENT receiver.
    for (const serviceName of [EXPO_SERVICE_NAME, FIREBASE_BASE_SERVICE_NAME]) {
      if (!services.some((item) =>
        item.$?.["android:name"] === serviceName && item.$?.["tools:node"] === "remove"
      )) {
        services.push({ $: { "android:name": serviceName, "tools:node": "remove" } });
      }
    }

    if (!services.some((item) => item.$?.["android:name"] === SERVICE_NAME)) {
      services.push({
        $: { "android:name": SERVICE_NAME, "android:exported": "false" },
        "intent-filter": [{
          action: [{ $: { "android:name": "com.google.firebase.MESSAGING_EVENT" } }],
        }],
      });
    }

    const mainActivity = (application.activity || []).find((item) =>
      (item.$?.["android:name"] || "").endsWith(".MainActivity")
    );
    if (!mainActivity) {
      throw new Error("AnySkill full-screen incoming requests could not find the generated MainActivity.");
    }
    mainActivity.$["android:showWhenLocked"] = "true";
    mainActivity.$["android:turnScreenOn"] = "true";
    return config;
  });
}

function withFirebaseMessagingDependency(config) {
  return withAppBuildGradle(config, (config) => {
    const gradle = config.modResults;
    const dependency = 'implementation "com.google.firebase:firebase-messaging:25.0.1"';
    if (!gradle.contents.includes("com.google.firebase:firebase-messaging:")) {
      gradle.contents = gradle.contents.replace(/dependencies\s*\{/, (match) => `${match}\n    ${dependency}`);
    }
    return config;
  });
}

function withIncomingRequestService(config) {
  return withDangerousMod(config, ["android", async (config) => {
    const projectRoot = config.modRequest.projectRoot;
    const source = path.join(__dirname, "AnySkillFirebaseMessagingService.kt");
    const destination = path.join(
      projectRoot,
      "android/app/src/main/java/com/anyskill/mobile/AnySkillFirebaseMessagingService.kt"
    );
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);

    // Android notification channels need a native res/raw sound resource.
    const soundSource = path.join(projectRoot, "assets/sounds/incoming_request.wav");
    const soundDestination = path.join(projectRoot, "android/app/src/main/res/raw/incoming_request.wav");
    if (!fs.existsSync(soundSource)) {
      throw new Error("AnySkill incoming-request notification sound asset is missing.");
    }
    fs.mkdirSync(path.dirname(soundDestination), { recursive: true });
    fs.copyFileSync(soundSource, soundDestination);
    return config;
  }]);
}

module.exports = function withIncomingRequestFullScreen(config) {
  return withIncomingRequestService(withFirebaseMessagingDependency(withIncomingRequestManifest(config)));
};
