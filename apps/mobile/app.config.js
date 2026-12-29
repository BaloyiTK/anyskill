const fs = require("node:fs");
const path = require("node:path");
const { expo } = require("./app.json");

function readEnvValue(filePath, name) {
  if (!fs.existsSync(filePath)) return undefined;
  const line = fs.readFileSync(filePath, "utf8").split(/\r?\n/).find((entry) =>
    new RegExp("^\\s*(?:export\\s+)?" + name + "\\s*=").test(entry)
  );
  if (!line) return undefined;
  const value = line.slice(line.indexOf("=") + 1).trim();
  return value.replace(/^(['"])(.*)\1$/, "$2").replace(/\s+#.*$/, "");
}

function envValue(name) {
  return process.env[name]
    || readEnvValue(path.resolve(__dirname, "../../.env"), name)
    || readEnvValue(path.resolve(__dirname, ".env"), name);
}

module.exports = () => {
  const android = { ...expo.android };
  const ios = { ...expo.ios };

  // EAS File environment variable or local path. Never commit google-services.json.
  const googleServicesValue = envValue("GOOGLE_SERVICES_JSON");
  if (googleServicesValue) {
    const googleServicesPath = path.isAbsolute(googleServicesValue)
      ? googleServicesValue
      : path.resolve(__dirname, googleServicesValue);
    if (fs.existsSync(googleServicesPath)) {
      android.googleServicesFile = googleServicesPath;
    } else {
      console.warn("[AnySkill] GOOGLE_SERVICES_JSON was set but the file does not exist at " + googleServicesPath);
    }
  } else if (process.env.EAS_BUILD === "true" && process.env.EAS_BUILD_PLATFORM === "android") {
    // Do not publish an EAS binary that silently ships without Android push
    // notifications. Supply GOOGLE_SERVICES_JSON as an EAS file environment
    // variable for the selected build environment.
    throw new Error("[AnySkill] GOOGLE_SERVICES_JSON is required for EAS Android builds; configure it as an EAS file environment variable.");
  } else {
    console.warn("[AnySkill] GOOGLE_SERVICES_JSON is missing; Android FCM will not initialize in this native build.");
  }

  // These client keys are embedded in the native binary and must be restricted
  // to the AnySkill package/bundle identifiers and the required Maps SDK APIs.
  const androidMapsKey = envValue("GOOGLE_MAPS_ANDROID_API_KEY") || envValue("GOOGLE_MAPS_API_KEY");
  // Keep the canonical web key platform-specific in EAS, then expose it under
  // Expo's required EXPO_PUBLIC_ name for the browser bundle. The existing
  // public variable remains a local/backward-compatible fallback.
  const webMapsKey = envValue("GOOGLE_MAPS_WEB_API_KEY") || envValue("EXPO_PUBLIC_GOOGLE_MAPS_API_KEY");
  if (webMapsKey) {
    process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY = webMapsKey;
  } else {
    console.warn("[AnySkill] GOOGLE_MAPS_WEB_API_KEY is missing; web Google Maps may not render.");
  }
  const iosMapsKey = envValue("GOOGLE_MAPS_IOS_API_KEY");
  if (androidMapsKey) {
    android.config = {
      ...android.config,
      googleMaps: { ...android.config?.googleMaps, apiKey: androidMapsKey },
    };
  } else {
    console.warn("[AnySkill] GOOGLE_MAPS_ANDROID_API_KEY is missing; Android Google Maps may not render.");
  }
  if (iosMapsKey) {
    ios.config = { ...ios.config, googleMapsApiKey: iosMapsKey };
  } else {
    console.warn("[AnySkill] GOOGLE_MAPS_IOS_API_KEY is missing; iOS Google Maps may not render.");
  }

  // react-native-maps needs its own config plugin to inject the Android Maps
  // API key into the native manifest for standalone/development builds.
  const plugins = (expo.plugins || []).filter((plugin) =>
    (Array.isArray(plugin) ? plugin[0] : plugin) !== "react-native-maps"
  );
  if (androidMapsKey) {
    plugins.push([
      "react-native-maps",
      { androidGoogleMapsApiKey: androidMapsKey },
    ]);
  }

  return {
    ...expo,
    plugins,
    android,
    ios,
    extra: {
      ...expo.extra,
      eas: {
        ...expo.extra?.eas,
        projectId: "33d8af01-8dd1-4c8a-89bd-d7b57e21447c",
      },
    },
  };
};
