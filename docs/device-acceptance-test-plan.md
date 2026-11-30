# AnySkill physical-device acceptance plan

Use an EAS development/preview build installed on a physical device. Expo Go is not a substitute for validating native Google Sign-In, background location, FCM/APNs or Google Maps SDK configuration.

Record each case as **PASS**, **FAIL** or **BLOCKED**, with device model, OS version, app build number, timestamp and a redacted screenshot/log where useful. Never attach ID documents, access tokens, card numbers, CVV values or unredacted personal data to test evidence.

## Before installing

- [ ] EAS build uses package/bundle ID `com.anyskill.mobile` and the correct EAS project.
- [ ] Android `GOOGLE_SERVICES_JSON` file variable and FCM v1 service-account credential are configured.
- [ ] iOS APNs credential is configured in EAS.
- [ ] Android and iOS Google Maps SDK keys are configured and restricted to the app identifiers; Android key also matches the signing certificate SHA-1.
- [ ] Google OAuth client IDs match package/bundle identifiers, signing certificate and server-side audience configuration.
- [ ] API URL, CORS origins, Render proxy hops, SMTP, Cloudinary and worker environment are confirmed.
- [ ] Use PayFast sandbox only. Do not use real cards or real customer funds; live payment and payout are not enabled.

## Account and identity

- [ ] Register a Seeker, verify email and complete the full profile.
- [ ] Confirm the welcome email arrives and states that skills/identity are pending where appropriate.
- [ ] Confirm an unverified Seeker cannot submit a service request.
- [ ] Upload an allowed identity document and confirm upload progress, preview privacy and pending status.
- [ ] Register a Provider, submit skills and identity evidence, and verify the reviewer queue displays the correct private evidence.
- [ ] Confirm unverified Providers cannot go online, offer or accept work.
- [ ] Confirm a reviewer can request/record a decision, and the account status refreshes without stale UI.

## Marketplace discovery and matching

- [ ] Activate an approved Provider skill and set the Provider online.
- [ ] Submit a request for that exact skill from a verified Seeker.
- [ ] Confirm only the highest-ranked eligible Provider receives the first offer opportunity.
- [ ] Confirm the next Provider is contacted only after the response window expires or the current Provider declines.
- [ ] Confirm ranking follows exact requested skill, same-skill completed jobs, skill experience, then eligible distance.
- [ ] Confirm on-site matching respects fresh GPS, accuracy, the Seeker radius and Provider travel limit.
- [ ] Confirm remote requests only match Providers with a compatible remote delivery mode.
- [ ] With no online eligible Provider, confirm the request is still accepted and remains queued rather than disappearing.
- [ ] Confirm a Seeker cannot create a second active request, including with two devices submitting concurrently.

## Job lifecycle, chat and location

- [ ] Provider accepts the quoted hourly rate; confirm there is no call-out or assessment fee.
- [ ] Provider taps “I’m coming”; Seeker receives the incoming-request notification on Android channel `incoming_requests`.
- [ ] Tap the push notification and confirm it opens the correct request/job.
- [ ] Confirm live Provider location updates while en route and the map shows Google Maps, not an OSM tile layer.
- [ ] Background the app, lock the device, and verify location updates continue within the OS-permitted background limits.
- [ ] Reload both apps and confirm the en-route/arrived/assessment stage is restored from the API.
- [ ] Provider marks arrival and submits assessment notes and draft hours.
- [ ] Provider submits the final estimate; Seeker must separately approve before work can start.
- [ ] Confirm chat works for both parties from acceptance through completion/cancellation and survives app reload.
- [ ] Test cancellation from each side at each allowed stage; record what happens to partial hours, approved extras and any outstanding amount. Do not treat partial-work settlement as approved until the business policy is confirmed.
- [ ] Provider submits completion notes and optional images; Seeker approves completion.
- [ ] Confirm the Provider's 90% earnings figure appears after completion approval and before successful debit, while the debit/payment status remains a separate field.
- [ ] Submit one rating from each party; confirm the request only closes after both reviews exist and each review is tied to the completed job.

## Payments and account deletion

- [ ] In sandbox only, start one checkout and confirm the amount equals approved labour plus approved extras, with no assessment fee.
- [ ] Confirm a PayFast `PENDING` ITN does not mark a payment failed or paid.
- [ ] Confirm a `COMPLETE` ITN updates the job and ledger once; replay the same ITN and confirm no duplicate ledger or payout amount is created.
- [ ] Simulate an ambiguous gateway/network response and confirm the checkout remains pending for reconciliation rather than inviting a second charge.
- [ ] Confirm simulated payment is unavailable unless `PAYMENTS_SIMULATION_ENABLED=true` is explicitly set in a controlled test environment.
- [ ] Confirm account deletion is blocked while the user has an open request, active/disputed job, pending offer/match, unsettled payment/payout, active saved card or pending card registration.
- [ ] Remove a saved sandbox card, then verify account deletion can proceed when no other blockers remain.

## Resilience and device-specific checks

- [ ] Test loss of mobile data during matching, chat, assessment, completion and payment; confirm state is recovered from the API after reconnect.
- [ ] Deny location permission, then grant it; verify the UI explains the limitation and resumes correctly.
- [ ] Deny notification permission, then enable it in system settings; verify token registration and a real test push.
- [ ] Verify Android notification channel `incoming_requests` exists and has the expected importance/sound.
- [ ] Verify iOS APNs delivery and action/deep-link handling separately.
- [ ] Verify Google Maps tiles, markers and route polylines on each supported platform.
- [ ] Test app upgrade from the previous installed build, not only a clean install.
- [ ] Test slow network, API restart and app process termination during an active job; no duplicate offers, charges or completion submissions should result.

## Acceptance gate

Physical-device acceptance is not complete until the relevant cases pass on each supported OS. The repository CI suite does not replace native EAS builds, Firebase/APNs credential checks, live device push/location/map tests or a real gateway merchant certification. Real-money payment and Provider payout remain blocked until the gateway decision, production merchant setup, settlement, refund and reconciliation paths are approved and tested.
