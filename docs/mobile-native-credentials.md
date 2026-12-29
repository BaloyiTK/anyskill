# Mobile native service credentials

The app configuration reads the following EAS environment variables. Add them separately to the **development**, **preview**, and **production** environments as appropriate.

| Variable | EAS visibility/type | Purpose |
|---|---|---|
| `GOOGLE_SERVICES_JSON` | File | Path to Firebase `google-services.json`; enables Android FCM registration |
| `GOOGLE_MAPS_ANDROID_API_KEY` | Sensitive or plaintext | Android Maps SDK key, restricted to package `com.anyskill.mobile` and the EAS signing SHA-1 |
| `GOOGLE_MAPS_WEB_API_KEY` | Sensitive or plaintext | Web Maps JavaScript API key; exposed to the web bundle as `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` and restricted to approved HTTP referrers |\n| `GOOGLE_MAPS_IOS_API_KEY` | Sensitive or plaintext | iOS Maps SDK key, restricted to bundle `com.anyskill.mobile` |

## Firebase / Android push

1. Download the Firebase project's `google-services.json` for Android package `com.anyskill.mobile`.
2. Add it to EAS as a **File** environment variable named `GOOGLE_SERVICES_JSON`; do not commit a private service-account JSON key.
3. Separately configure the Firebase service-account key for FCM v1 in EAS project credentials. The file and the service-account key serve different purposes.
4. Rebuild the Android native app after configuration changes, then test an actual device token and an incoming-request push.

## iOS push

Configure an APNs authentication key in the EAS project credentials for bundle identifier `com.anyskill.mobile`. APNs credentials are stored by EAS and cannot be verified by resolving `app.json`; test a real iOS device push after rebuilding.

## Google Sign-In

- Add `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` and `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` to each relevant EAS environment. The Web value must be an OAuth client of type **Web**. The Android value must be an OAuth client of type **Android**.
- When using Firebase to manage the Android OAuth registrations, open the Firebase project, enable **Authentication → Sign-in method → Google**, and save the provider. This enables the Google provider in the Firebase project for OAuth configuration; AnySkill still verifies Google ID tokens on its own API and does not use Firebase Authentication sessions.
- In **Project settings → General → Your apps**, select the Android app whose package is exactly `com.anyskill.mobile`. Add the **SHA-1** (not SHA-256) of the certificate that signed the exact APK being tested. For an EAS development APK, obtain it from `eas credentials -p android`; do not substitute a local debug key or a Play App Signing key unless that is the certificate used by the installed APK.
- Download a fresh `google-services.json` after adding the SHA-1 and enabling Google. For the matching Android app entry, verify that `oauth_client` includes an entry with `client_type: 1`, package `com.anyskill.mobile`, and the exact signing certificate hash, plus an entry with `client_type: 3` for a Web OAuth client. A file with no Android OAuth entry and no Web OAuth entry is not ready for native Google Sign-In.
- Set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` to the ID from the `client_type: 3` entry. Set `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` to the ID from the matching `client_type: 1` entry. The native `GoogleSignin.configure({ webClientId })` call uses the **Web** ID, not the Android ID.
- Upload the refreshed file to the EAS `development` environment as the file variable `GOOGLE_SERVICES_JSON` (for example: `eas env:set --name GOOGLE_SERVICES_JSON --value ./google-services.json --type file --environment development --visibility secret`). The separate FCM V1 service-account credential does not replace this file variable.
- Set the matching `GOOGLE_WEB_CLIENT_ID` and comma-separated `GOOGLE_OAUTH_CLIENT_IDS` on the API service. The allowlist must include the Web, Android and iOS client IDs used by the app.
- Configure `GOOGLE_WEB_CLIENT_SECRET` only on the API service (never in an `EXPO_PUBLIC_*` variable) for the server-side web authorization-code exchange.
- Set `GOOGLE_WEB_REDIRECT_URIS` on the API service to the exact production web callback URI(s), comma-separated. Keep `http://localhost:8081` only where local web OAuth is intentionally supported.
- Verify the iOS client against bundle `com.anyskill.mobile`.
- After changing Android SHA-1 fingerprints or OAuth client registrations, allow Google configuration to propagate, upload the refreshed file to EAS, rebuild the native app and reinstall that APK. A Metro reload cannot change the signing certificate embedded in an already-installed APK.
- On Android, a `cancelled` result after account selection is not necessarily a user cancellation; treat it as a possible Google OAuth/signing-configuration mismatch and verify the installed APK's SHA-1 before changing application code.

## Google Maps

- Enable Maps SDK for Android and restrict the Android key to `com.anyskill.mobile` plus the SHA-1 fingerprint of the signing certificate used for the relevant EAS build.
- Enable Maps SDK for iOS and restrict the key to bundle `com.anyskill.mobile`. Both native map components explicitly select `PROVIDER_GOOGLE`; Apple Maps is not the intended iOS fallback.
- The web map uses `GOOGLE_MAPS_WEB_API_KEY`, which app configuration exposes to the web bundle as `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`; restrict it to Maps JavaScript API and approved web referrers.
- The API's Places and Routes keys are server-side credentials and must not be reused as mobile SDK keys.

The native config checker warns when these values are absent. A green TypeScript check does not prove that Firebase or Google Maps credentials are present in EAS.
