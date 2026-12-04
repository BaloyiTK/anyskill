import fs from "node:fs";
import path from "node:path";

const root = process.argv[2];
if (!root || !fs.existsSync(root)) {
  throw new Error("Pass the Android app build/intermediates directory to this check.");
}

const expectedService = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
const removedCustomService = "com.anyskill.mobile.AnySkillFirebaseMessagingService";
const candidates = [];

function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(fullPath);
    else if (entry.isFile() && entry.name === "AndroidManifest.xml") {
      const xml = fs.readFileSync(fullPath, "utf8");
      if (xml.includes(expectedService) && xml.includes("com.google.firebase.MESSAGING_EVENT")) {
        candidates.push({ file: fullPath, xml });
      }
    }
  }
}

visit(root);
if (candidates.length === 0) {
  throw new Error("No merged Android manifest contains Expo's Firebase notification service.");
}

const allFailures = [];
for (const candidate of candidates) {
  const failures = [];
  const file = candidate.file;
  const xml = candidate.xml;
  const services = [...xml.matchAll(/<service\\b[\\s\\S]*?<\\/service>/g)].map((match) => match[0]);
  const messagingServices = services.filter((service) => service.includes("com.google.firebase.MESSAGING_EVENT"));
  const expoMessagingServices = messagingServices.filter((service) => service.includes(expectedService));
  const customMessagingServices = messagingServices.filter((service) => service.includes(removedCustomService));

  if (messagingServices.length !== 1) {
    const names = messagingServices.map((service) => service.match(/android:name="([^"]+)"/)?.[1] || "<name missing>");
    failures.push(file + ": expected exactly one Firebase messaging service, found " + messagingServices.length + "; registered services: " + names.join(", "));
  }
  if (expoMessagingServices.length !== 1) failures.push(file + ": Expo Firebase messaging service is not uniquely registered");
  if (customMessagingServices.length !== 0) failures.push(file + ": obsolete custom incoming-request service is still registered");
  if (xml.includes('android:name="android.permission.USE_FULL_SCREEN_INTENT"')) {
    failures.push(file + ": marketplace notifications must not request full-screen intent access");
  }

  if (failures.length === 0) {
    console.log("Verified merged Android manifest: " + file);
    console.log("Expo's notification service is the sole Firebase messaging receiver.");
    console.log("No custom full-screen service or USE_FULL_SCREEN_INTENT permission is registered.");
    process.exit(0);
  }
  allFailures.push(...failures);
}

throw new Error(allFailures.join("\\n"));
