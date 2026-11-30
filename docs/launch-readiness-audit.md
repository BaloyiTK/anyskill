# AnySkill launch-readiness audit

**Branch:** `developmentBranch`  
**Audit date:** 30 November 2026  
**Decision:** **Not yet launch-ready.** The repository's automated checks are green, but external native credentials, production payment/settlement, operational controls and physical-device acceptance remain open.

## Verified in repository and CI

| Area | Status | Evidence / notes |
|---|---|---|
| API build and TypeScript | PASS | API build and workspace typechecks pass in CI |
| Database and PostGIS | PASS | CI applies migrations and verifies PostGIS/geographic index |
| Authentication concurrency | PASS | CI auth concurrency tests pass |
| Marketplace request creation | PASS | Seeker identity is rechecked under a user-row lock; one-active-request race is covered |
| Provider matching | PASS | Exact approved skill, online/identity eligibility, completed jobs, skill experience and distance ranking; one Provider notified at a time |
| Provider/Seeker lifecycle | PASS | Incoming-action and role/mode transition tests pass |
| Pricing | PASS | Assessment required, assessment fee zero; final amount is approved labour plus approved extras; 90/10 ledger split covered |
| Mutual reviews | PASS | Both review paths lock the job row before checking reciprocal reviews and closing the request |
| PayFast callback safety | PASS | Checkout reservation, duplicate ITN handling, pending/ambiguous callbacks and saved-card setup replay tests |
| Account deletion safety | PASS | Deletion is blocked while requests/jobs/offers/matches, unsettled payments/payouts or active/pending PayFast card state exists |
| Expo config resolution | PASS | CI resolves native Expo configuration and verifies package IDs, EAS project, location, notifications, maps plugin and Google Sign-In |
| Worker runtime | IMPLEMENTED | Marketplace poller runs in the API process by default; a separate paid Render worker is not required for the single-service setup |

The latest completed full code-validation run before the documentation-only acceptance-plan commit passed: [CI run 46488570468](https://github.com/BaloyiTK/anyskill/actions/runs/46488570468). The current branch head adds documentation only; its CI run should still be observed before merging.

## External configuration still required

The resolved native Expo configuration currently emits these warnings in CI:

- Android FCM: `android.googleServicesFile` is missing. Configure the EAS File environment variable `GOOGLE_SERVICES_JSON` and the FCM v1 service-account credential.
- Android Google Maps SDK key is missing.
- iOS Google Maps SDK key is missing.

The dynamic app config now reads `GOOGLE_SERVICES_JSON`, `GOOGLE_MAPS_ANDROID_API_KEY` and `GOOGLE_MAPS_IOS_API_KEY`. Setup instructions are in [mobile native credentials](mobile-native-credentials.md). The iOS APNs credential must also be configured in EAS. These account-level credentials were not changed or verified during this code audit.

Also verify in the deployed environment:

- Google OAuth web/Android/iOS client IDs, Android signing SHA-1 and server-side token audiences.
- Render `TRUST_PROXY_HOPS`, `CORS_ALLOWED_ORIGINS`, database URL, SMTP/Brevo, Cloudinary, Places/Routes API keys and `MARKETPLACE_WORKER_ENABLED`.
- Production API health, migration status, worker retry activity and delivery logs.

## Payment and settlement release gate

- Current code contains a PayFast **sandbox-only** checkout, saved-card tokenisation and ITN callback implementation.
- The approved payment architecture document still describes PayGate pre-authorisation/capture. PayFast sandbox is not an approved replacement unless the product owner explicitly confirms that gateway change.
- Live merchant processing, provider payouts, refunds, chargebacks and transaction reconciliation are not implemented/verified.
- The 90% Provider / 10% platform split is calculated and ledgered; it is not a completed payout rail.
- Simulated payment is disabled unless `PAYMENTS_SIMULATION_ENABLED=true` is explicitly set for a controlled test environment.
- Cancellation is supported by either party, including during an open dispute. The amount due for partial work or approved extras when a job is cancelled still needs a business rule.

Do not accept real customer funds or claim provider payouts are operational until the gateway decision, merchant certification, pre-authorisation/capture or approved alternative, payout, refund and reconciliation paths are completed and tested.

## Identity, privacy and operations

- Identity upload, private evidence previews, reviewer queue and manual approve/reject workflow are implemented. No third-party identity-verification provider is integrated.
- A trained reviewer process, review criteria, turnaround/escalation, POPIA purpose/retention/deletion policy and audit-retention basis still need operational sign-off.
- Admin identity and dispute workflows exist. Support-ticket management, fraud/risk tooling, reported-review moderation, transaction reconciliation, refunds/payouts and a staff-audit viewing workflow remain gaps for a fully operated marketplace.
- Rate limiting is implemented, but the current throttler store is in-memory. Configure shared storage before scaling to multiple API replicas and add operational abuse monitoring.

## Physical-device acceptance

The app has not had an EAS native build or physical-device acceptance in this audit. Complete the checklist in [physical-device acceptance plan](device-acceptance-test-plan.md) on each supported OS. In particular verify real FCM/APNs delivery, Google Maps tiles/routes, background location, push deep links, OAuth sign-in, reload persistence, payment sandbox callbacks and cancellation/review flows.

## Launch decision

**Do not declare market-ready yet.** Required next gates are:

1. Add and verify EAS Firebase, APNs, Google Maps and OAuth credentials.
2. Confirm PayGate versus PayFast as the approved gateway and complete production payment, payout, refund and reconciliation.
3. Approve partial-work cancellation settlement and operational identity/privacy/support procedures.
4. Complete native EAS builds and physical-device acceptance on supported platforms.
5. Verify Render production health, environment, database migrations and worker operation.
