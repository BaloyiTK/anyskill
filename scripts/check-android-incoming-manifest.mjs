import fs from "node:fs";
import path from "node:path";

const root = process.argv[2];
if (!root || !fs.existsSync(root)) {
  throw new Error("Pass the Android app build/intermediates directory to this check.");
}

const expectedService = "com.anyskill.mobile.AnySkillFirebaseMessagingService";
const expoService = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
const candidates = [];

function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(fullPath);
    else if (entry.isFile() && entry.name === "AndroidManifest.xml") {
      const xml = fs.readFileSync(fullPath, "utf8");
      if (xml.includes(expectedService) && xml.includes("android.permission.USE_FULL_SCREEN_INTENT")) {
        candidates.push({ file: fullPath, xml });
      }
    }
  }
}

visit(root);
if (candidates.length === 0) {
  throw new Error("No merged Android manifest contains the custom messaging service and full-screen permission.");
}

const allFailures = [];
for (const candidate of candidates) {
  const failures = [];
  const file = candidate.file;
  const xml = candidate.xml;
  const services = [...xml.matchAll(/<service\b[\s\S]*?<\/service>/g)].map((match) => match[0]);
  const messagingServices = services.filter((service) =>
    service.includes("com.google.firebase.MESSAGING_EVENT"),
  );
  const customMessagingServices = messagingServices.filter((service) =>
    service.includes(expectedService),
  );
  const expoMessagingServices = messagingServices.filter((service) =>
    service.includes(expoService),
  );
  const customService = customMessagingServices[0] || "";

  if (messagingServices.length !== 1) {
    const serviceNames = messagingServices.map((service) => service.match(/android:name="([^"]+)"/)?.[1] || "<name missing>");
    failures.push(file + ": expected exactly one Firebase messaging service, found " + messagingServices.length + "; registered services: " + serviceNames.join(", "));
  }
  if (customMessagingServices.length !== 1) failures.push(file + ": custom AnySkill Firebase messaging service is not uniquely registered");
  if (expoMessagingServices.length !== 0) failures.push(file + ": Expo Firebase messaging service is still registered alongside the custom service");
  if (!/android:exported="false"/.test(customService)) failures.push(file + ": custom Firebase messaging service must be non-exported");
  if (!xml.includes('android:name="android.permission.USE_FULL_SCREEN_INTENT"')) failures.push(file + ": USE_FULL_SCREEN_INTENT permission is missing");

  const mainActivity = [...xml.matchAll(/<activity\b[\s\S]*?<\/activity>/g)]
    .map((match) => match[0])
    .find((activity) => /android:name="(?:com\.anyskill\.mobile\.)?\.?MainActivity"/.test(activity));
  if (!mainActivity) failures.push(file + ": generated MainActivity was not found");
  else {
    if (!/android:showWhenLocked="true"/.test(mainActivity)) failures.push(file + ": MainActivity is missing showWhenLocked=true");
    if (!/android:turnScreenOn="true"/.test(mainActivity)) failures.push(file + ": MainActivity is missing turnScreenOn=true");
  }

  if (failures.length === 0) {
    console.log("Verified merged Android manifest: " + file);
    console.log("Exactly one custom Firebase messaging service is registered; Expo's service is removed.");
    console.log("Full-screen permission and MainActivity lock-screen attributes are present.");
    process.exit(0);
  }
  allFailures.push(...failures);
}

throw new Error(allFailures.join("\n"));
