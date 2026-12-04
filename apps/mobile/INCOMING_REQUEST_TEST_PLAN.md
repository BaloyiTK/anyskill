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
1. **Foreground:** Keep AnySkill open on Provider Home. Publish a matching request. Confirm the normal system notification banner/list appears and the in-app incoming-request screen opens after the request is validated. Confirm the screen's ringtone loops continuously (not repeated push notifications) and stops immediately on Accept, Decline, cancellation, or expiry. Avoid a duplicate one-shot notification sound while the looping ringtone is active.
2. **Another app open:** Put AnySkill in the background and open another app. Publish a matching request. Confirm the high-importance notification can appear as a heads-up alert and exposes Accept / Decline actions.
3. **Lock screen:** Lock the device and publish a matching request. Confirm a normal visible AnySkill notification appears on the lock screen with the configured notification sound, subject to device settings. It must not force a full-screen takeover. Tap the notification to open AnySkill, show the incoming-request screen, and verify the request is refreshed from the authenticated API before Accept / Decline is enabled.
4. **App terminated / cold start:** Remove AnySkill from Recents without using Android Settings > Force stop, then publish a matching request. Confirm the OS displays the notification. Tap the notification and separately test Accept / Decline. Confirm the action waits for saved-session restoration, is submitted once, and stale/closed requests are rejected.
5. **Permission/channel disabled:** Disable AnySkill notifications or the incoming-request channel. Confirm Android does not display the notification while disabled. The request remains pending on the server; after notifications are re-enabled, validate delivery with a newly matched request. Do not expect a full-screen in-app takeover.

## iOS
1. **Foreground:** Keep AnySkill open on Provider Home. Confirm the normal incoming-request notification is presented, the incoming-request screen opens after validation, and its ringtone loops until the request is answered or expires.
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
- Incoming service requests are ordinary high-priority notifications, not calls or alarms. AnySkill must not request or use Android full-screen intent access for marketplace requests.
- Expo/FCM delivers one visible notification for `MATCHED_REQUEST` in foreground, background, and lock-screen states. The notification tap or Accept / Decline action is the only notification-driven entry point into the in-app request flow.
- iOS controls banner and lock-screen presentation. AnySkill cannot force a third-party full-screen overlay over other apps.
- Android notification presentation follows the user's channel, lock-screen, Do Not Disturb, and heads-up settings. AnySkill does not override those system preferences.
