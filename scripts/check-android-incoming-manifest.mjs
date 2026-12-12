import fs from "node:fs";
import path from "node:path";

const root = process.argv[2];
if (!root || !fs.existsSync(root)) {
  throw new Error("Pass the Android app build/intermediates directory to this check.");
}

const expectedService = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
const removedCustomService = "com.anyskill.mobile.AnySkillFirebaseMessagingService";
let finalManifest = null;

function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(fullPath);
    else if (
      entry.isFile()
      && entry.name === "AndroidManifest.xml"
      && fullPath.includes(path.join("merged_manifests", "debug", "processDebugManifest"))
    ) {
      finalManifest = { file: fullPath, xml: fs.readFileSync(fullPath, "utf8") };
    }
  }
}

visit(root);
if (!finalManifest) {
  throw new Error("The final merged Android debug manifest was not generated.");
}

const { file, xml } = finalManifest;
// Include both self-closing and nested service declarations. A simple
// <service>...</service> expression can accidentally absorb adjacent entries.
const services = [...xml.matchAll(/<service\b[^>]*\/>|<service\b[^>]*>[\s\S]*?<\/service>/g)]
  .map((match) => match[0]);
const messagingServices = services.filter((service) => service.includes("com.google.firebase.MESSAGING_EVENT"));
const serviceName = (service) => service.match(/android:name="([^"]+)"/)?.[1] || "<name missing>";
const expoMessagingServices = messagingServices.filter((service) => serviceName(service) === expectedService);
const firebaseSdkServices = messagingServices.filter((service) => serviceName(service) === "com.google.firebase.messaging.FirebaseMessagingService");
const customMessagingServices = messagingServices.filter((service) => serviceName(service) === removedCustomService);
const unexpectedMessagingServices = messagingServices.filter((service) =>
  ![expectedService, "com.google.firebase.messaging.FirebaseMessagingService", removedCustomService].includes(serviceName(service))
);

const failures = [];
if (expoMessagingServices.length !== 1) failures.push("Expected exactly one Expo Firebase messaging service, found " + expoMessagingServices.length);
if (firebaseSdkServices.length > 1) failures.push("Firebase SDK base messaging service is registered more than once");
if (unexpectedMessagingServices.length !== 0) {
  failures.push("Unexpected Firebase messaging services are registered: " + unexpectedMessagingServices.map(serviceName).join(", "));
}
if (customMessagingServices.length !== 0) failures.push("Obsolete custom incoming-request service is still registered");
if (xml.includes('android:name="android.permission.USE_FULL_SCREEN_INTENT"')) {
  failures.push("Marketplace notifications must not request full-screen intent access");
}
if (xml.includes('android:name="android.permission.ACCESS_BACKGROUND_LOCATION"')) {
  failures.push("Android Provider tracking must not request background location when using the user-initiated foreground service");
}
if (!xml.includes('android:name="android.permission.FOREGROUND_SERVICE_LOCATION"')) {
  failures.push("Android Provider tracking must include the location foreground-service permission");
}

if (failures.length > 0) throw new Error(file + ": " + failures.join("; "));
console.log("Verified merged Android manifest: " + file);
console.log("Expo's notification service is registered exactly once; the Firebase SDK base service is allowed.");
console.log("No custom full-screen service or USE_FULL_SCREEN_INTENT permission is registered.");
