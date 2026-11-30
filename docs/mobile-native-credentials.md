# Mobile native service credentials

The app configuration reads the following EAS environment variables. Add them separately to the **development**, **preview**, and **production** environments as appropriate.

| Variable | EAS visibility/type | Purpose |
|---|---|---|
| `GOOGLE_SERVICES_JSON` | File | Path to Firebase `google-services.json`; enables Android FCM registration |
| `GOOGLE_MAPS_ANDROID_API_KEY` | Sensitive or plaintext | Android Maps SDK key, restricted to package `com.anyskill.mobile` and the EAS signing SHA-1 |
| `GOOGLE_MAPS_IOS_API_KEY` | Sensitive or plaintext | iOS Maps SDK key, restricted to bundle `com.anyskill.mobile` |

## Firebase / Android push

1. Download the Firebase project's `google-services.json` for Android package `com.anyskill.mobile`.
2. Add it to EAS as a **File** environment variable named `GOOGLE_SERVICES_JSON`; do not commit a private service-account JSON key.
3. Separately configure the Firebase service-account key for FCM v1 in EAS project credentials. The file and the service-account key serve different purposes.
4. Rebuild the Android native app after configuration changes, then test an actual device token and an incoming-request push.

## iOS push

Configure an APNs authentication key in the EAS project credentials for bundle identifier `com.anyskill.mobile`. APNs credentials are stored by EAS and cannot be verified by resolving `app.json`; test a real iOS device push after rebuilding.

## Google Maps

- Enable Maps SDK for Android and restrict the Android key to `com.anyskill.mobile` plus the SHA-1 fingerprint of the signing certificate used for the relevant EAS build.
- Enable Maps SDK for iOS and restrict the key to bundle `com.anyskill.mobile`. Both native map components explicitly select `PROVIDER_GOOGLE`; Apple Maps is not the intended iOS fallback.
- The web map uses its separate `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`, restricted to Maps JavaScript API and approved web referrers.
- The API's Places and Routes keys are server-side credentials and must not be reused as mobile SDK keys.

The native config checker warns when these values are absent. A green TypeScript check does not prove that Firebase or Google Maps credentials are present in EAS.
