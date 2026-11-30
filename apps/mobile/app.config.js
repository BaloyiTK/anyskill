const { expo } = require("./app.json");

module.exports = () => {
  const android = { ...expo.android };
  const ios = { ...expo.ios };

  // EAS file-type environment variable. Keep google-services.json out of Git.
  if (process.env.GOOGLE_SERVICES_JSON) {
    android.googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  }

  // These client keys are embedded in the native binary and must be restricted
  // to the AnySkill package/bundle identifiers and the required Maps SDK APIs.
  if (process.env.GOOGLE_MAPS_ANDROID_API_KEY) {
    android.config = {
      ...android.config,
      googleMaps: {
        ...android.config?.googleMaps,
        apiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY,
      },
    };
  }

  if (process.env.GOOGLE_MAPS_IOS_API_KEY) {
    ios.config = {
      ...ios.config,
      googleMapsApiKey: process.env.GOOGLE_MAPS_IOS_API_KEY,
    };
  }

  return { ...expo, android, ios };
};
