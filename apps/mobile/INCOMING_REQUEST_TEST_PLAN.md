# Incoming service request validation

Run these checks on a physical Android device and a physical iPhone using an EAS development build. A simulator/emulator is useful for UI checks but is not sufficient to validate push delivery, lock-screen behavior, or OEM notification presentation.

## Setup
- Install the AnySkill development build and sign in as an approved Provider.
- Complete the Provider profile, enable notifications, and set availability to Available.
- Use a separate Skill Seeker account to publish a request that matches the Provider's approved skill and service area.
- Confirm the API created a `RequestMatch` with status `NOTIFIED` before testing the notification.

## Push registration preflight
- Confirm the built app uses the existing EAS project ID `e23992c5-708d-42fa-90c2-fcde9017e38e` and that `EXPO_PUBLIC_EAS_PROJECT_ID` is present in the selected EAS profile.
- Confirm Android Firebase Cloud Messaging is configured for package `com.anyskill.mobile`: provide Firebase `google-services.json` through the existing `GOOGLE_SERVICES_JSON` EAS file variable and configure FCM v1 credentials in the EAS project.
- After sign-in, verify notification permission is granted and the device is registered through `POST /notifications/devices`. The API should have a current push-device record for the signed-in Provider before testing a new request.
- In Android Settings, confirm AnySkill's **Incoming service requests** channel is enabled and set to High/Default or higher importance; also check Do Not Disturb and lock-screen notification settings.

## Android
1. **Foreground:** Keep AnySkill open on Provider Home. Publish a matching request. Confirm the full-screen in-app request modal opens once and no duplicate heads-up banner obscures it.
2. **Another app open:** Put AnySkill in the background and open another app. Publish a matching request. Confirm the high-importance notification can appear as a heads-up alert and exposes Accept / Decline actions.
3. **Lock screen:** Lock the device with the screen off and publish a matching request. Confirm the display wakes and the full AnySkill incoming-request screen opens automatically without tapping a notification. Confirm the request is refreshed from the authenticated API before Accept / Decline is enabled. If Android does not launch the full-screen Activity, inspect Special app access > Full-screen notifications for AnySkill and confirm the device/installer has granted it.
4. **App terminated / cold start:** Remove AnySkill from Recents without using Android Settings > Force stop, then publish a matching request. Confirm the OS displays the notification. Tap the notification and separately test Accept / Decline. Confirm the action waits for saved-session restoration, is submitted once, and stale/closed requests are rejected.
5. **Permission/channel disabled:** Disable AnySkill notifications or the incoming-request channel. Confirm the app does not claim notification delivery succeeded; foreground API reconciliation should still discover pending matches when the Provider returns to AnySkill.

## iOS
1. **Foreground:** Keep AnySkill open on Provider Home. Confirm the in-app request modal opens and a duplicate foreground banner is not shown.
2. **Background:** Open another app and publish a matching request. Confirm the banner/notification displays the registered Accept / Decline actions.
3. **Lock screen:** Lock the device and publish a matching request. Confirm the notification actions are available according to iOS notification settings and require authentication.
4. **App terminated:** Terminate AnySkill, then publish a matching request. Confirm tapping a notification or action launches AnySkill and the response is submitted once.

## Server-side assertions
- Accept creates exactly one `ProviderResponse` with status `OFFERED` and moves the match to `RESPONDED`.
- Decline creates exactly one `ProviderResponse` with status `DECLINED` and moves the match out of the pending `NOTIFIED` state.
- A second response, a response from a different Provider, or an action after the request is no longer open must be rejected without creating another response.
- A dismissed request must not immediately reopen in the same app session.
- A declined Provider must not be selected again for a later matching wave for the same request.

## Platform expectations
- Android full-screen presentation requires the `USE_FULL_SCREEN_INTENT` special app access on Android 14+. Sideloaded development builds may receive the platform default grant; Google Play can revoke the default grant for apps outside the calling/alarm eligibility categories. If access is denied, Android falls back to a high-priority notification. The app must never disguise marketplace requests as phone calls.
- The native FCM service handles only `MATCHED_REQUEST` messages while the app is backgrounded. It posts one stable-ID full-screen notification and opens the app with an `anyskill://incoming-request/{requestId}` link. Foreground matches continue through the existing Expo/React Native modal.
- iOS controls banner and lock-screen presentation. AnySkill cannot force a third-party full-screen overlay over other apps.
- Android full-screen intent access is enabled in the native manifest for explicit user/device authorization. This does not guarantee Google Play auto-grant; distribution must respect Android and Play policy and degrade to a high-priority notification if access is unavailable.
