# Account, authentication and identity verification

**Status:** Account/authentication foundation and manual identity-review workflow implemented. No third-party identity-verification provider is integrated; the launch operating model still needs confirmation.

## Account registration

- A single AnySkill account can use Skill Seeker Mode and Skill Provider Mode.
- Registration collects an email address and password; phone is optional in the initial API contract.
- Passwords are hashed with Argon2id before storage.
- Email addresses are normalized to lowercase.
- Email verification is required before login.
- Email verification is separate from identity verification.

## Authentication

- Signed access tokens expire after 15 minutes.
- Opaque refresh tokens expire after 30 days, rotate on use and are stored only as SHA-256 hashes.
- Logout revokes the refresh session; password reset revokes all active refresh sessions.
- Passwords are hashed with Argon2id. Email verification tokens expire after 24 hours; password reset tokens expire after 30 minutes. Both are single-use and stored only as hashes.
- Validation rejects unexpected request fields.
- Auth routes have per-IP throttles and the API has a global in-memory request limit. Production must use shared rate-limit storage (for multiple API instances), add account-based throttles, abuse monitoring, TLS, secret management and operational alerting.
- The mobile app stores access and refresh tokens using Expo SecureStore rather than ordinary application storage.

## Google sign-in

- Native mobile sign-in uses Expo AuthSession to obtain a Google OpenID Connect ID token. Browser sign-in uses the authorization-code flow with PKCE; the browser sends the one-time code and verifier to the API, and the API redeems the code using the configured Web OAuth client credentials. The browser never calls Google's token endpoint directly.
- The API verifies the resulting ID token's signature, issuer, expiry and audience using Google's supported Node.js authentication library. Only configured OAuth client IDs are accepted. Configure `GOOGLE_WEB_CLIENT_ID`, optional server-only `GOOGLE_WEB_CLIENT_SECRET`, and the exact `GOOGLE_WEB_REDIRECT_URIS` allowlist.
- A new Google account is created with the Google-verified email already marked as verified. It still starts with identity verification set to `NOT_STARTED`.
- Existing AnySkill accounts are never silently linked just because the email addresses match. The user signs in to the existing account first, then explicitly connects Google from the authenticated account screen. The Google email must match the AnySkill account email.
- A Google identity can only be linked to one AnySkill account.
- Google sign-in issues the same AnySkill access and refresh tokens as password sign-in. Google tokens are not used as AnySkill API access tokens.
- Google OAuth client IDs are public identifiers and are configured per mobile platform. No Google client secret is embedded in the mobile app.
- Huawei Android-compatible devices use the browser-based OAuth flow; availability depends on the device being able to reach Google's sign-in service. Native HarmonyOS NEXT remains a separate client integration.

## Identity verification and action gates

Identity verification is mandatory for both Skill Seekers and Skill Providers, but it is **not a blanket gate on viewing the marketplace or receiving a job request**. It is enforced when a user attempts a consequential action:

1. **Skill Seeker request submission:** A Skill Seeker must have identity status `VERIFIED` before submitting a service request. They may browse and prepare a request beforehand, but cannot publish/submit it until verified.
2. **Skill Provider incoming requests:** A Skill Provider may receive notifications and view incoming requests while unverified. This preserves the opportunity to review available work.
3. **Skill Provider acceptance:** When an unverified provider taps Accept, AnySkill must pause acceptance and show a clear identity-verification prompt. The provider must complete verification and reach `VERIFIED` status before acceptance can be submitted. After verification, they can return to the request and accept it if it is still available.
4. **Other marketplace actions:** Apply the relevant action-specific policy. Do not apply a blanket identity guard to read-only marketplace routes or incoming-request delivery.

The API must enforce these rules server-side; hiding or disabling a mobile button is not sufficient. The seeker-request creation endpoint and provider-accept endpoint must each check the authenticated user's current verification status immediately before performing the action. The provider acceptance must re-check that the request is still available after the verification flow.

- The API supports identity evidence upload, verification-case submission and status checks. Cases are created as `MANUAL_REVIEW`.
- The Admin Portal has a protected Identity Reviewer queue. Reviewers receive short-lived authenticated previews of the submitted evidence; approve/reject decisions update the account's verification status and write a staff audit record. Reviewers cannot approve their own identity.
- No third-party identity-verification provider SDK, session flow or webhook integration is implemented.
- User clients cannot set a provider reference or approve themselves.
- The submission endpoint only creates a pending case; it cannot mark a user verified.
- Suspended and revoked accounts cannot submit a new case through the ordinary user endpoint.
- Verification status must be read from trusted server-side records, not accepted from the client.

## Verification experience

- Explain the requirement at the point it matters: before a Seeker submits a request, and when a Provider tries to accept an incoming request.
- Tell the user why verification is needed, what the next step is, and whether their current verification is pending, needs more information, failed, suspended or verified.
- Preserve the provider's incoming request context during verification and provide a return-to-request path.
- Do not imply that submitting a verification case means the identity has been approved.

## Important distinction

Email verification proves control of an email inbox. It does not prove a person's legal identity. A submitted identity-verification case is not an approved identity check.

## API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/auth/register` | Create account and send email verification |
| POST | `/api/v1/auth/login` | Sign in after email verification |
| POST | `/api/v1/auth/google` | Verify Google ID token and sign in or create account |
| POST | `/api/v1/auth/google/link` | Link Google to the currently authenticated account |
| POST | `/api/v1/auth/verify-email` | Consume email verification token |
| POST | `/api/v1/auth/resend-verification` | Resend email verification link |
| POST | `/api/v1/auth/refresh` | Rotate refresh token |
| POST | `/api/v1/auth/logout` | Revoke refresh session |
| POST | `/api/v1/auth/forgot-password` | Request password reset |
| POST | `/api/v1/auth/reset-password` | Set a new password |
| GET | `/api/v1/auth/me` | Return authenticated account summary |
| GET | `/api/v1/identity-verification/status` | Read identity-verification status |
| POST | `/api/v1/identity-verification/submit` | Create a verification case |
| POST | `/api/v1/marketplace/requests` | Submit a service request (verified Seeker only) |
| GET | `/api/v1/marketplace/incoming-requests` | View open requests (unverified Providers may view) |
| GET | `/api/v1/marketplace/my-requests` | View the Seeker's own requests and Provider responses |
| POST | `/api/v1/marketplace/requests/:requestId/accept` | Send a Provider offer (verified Provider only; does not award job) |
| GET/POST | `/api/v1/marketplace/provider-profile` | Read or update Provider skills, service areas, delivery modes and availability |
| POST | `/api/v1/notifications/devices` | Register an Expo push token |
| GET | `/api/v1/notifications` | Read in-app notifications |
| PATCH | `/api/v1/notifications/:notificationId/read` | Mark a notification as read |

## Saved payment method during Skill Seeker profile setup

The intended payment experience collects the Skill Seeker's payment card during profile setup, before they request or approve work. This is a saved payment method, not an upfront charge.

- The card-entry experience must be provided by PayGate using a supported hosted/tokenised flow. AnySkill mobile and API must not receive, log or store the full primary account number (PAN) or card verification value (CVV).
- PayGate must return a gateway customer/payment-method token or equivalent reusable reference. AnySkill stores only that reference, gateway/customer identifiers as required, card brand, masked last four digits, expiry metadata where supplied, consent record and lifecycle status.
- The Seeker must explicitly consent to storing the payment method and using it for future AnySkill job payments. The Seeker can add, replace and remove a saved method; removal must be blocked or deferred where an active authorisation or unsettled transaction still depends on it.
- A card is not considered ready for job start merely because it was saved. AnySkill must obtain a successful authorisation for the approved estimate before the Provider is told to start.
- The gateway's support for card-on-file credentials, customer-initiated setup/verification, subsequent merchant-initiated authorisation and delayed capture must be confirmed for the actual PayGate Gateway merchant account before implementation. Do not assume PayWeb3 and PayHost expose identical capabilities.

The detailed payment state machine, authorisation/capture rules, settlement boundary and unresolved gateway checks are documented in `payment-and-settlement-workflow.md`.
 
## Local development

- PostgreSQL and Mailpit are available through the repository Docker Compose file.
- Mailpit captures verification and password-reset messages at `http://localhost:8025`.
- Mailpit is development-only. Production must use a real SMTP provider and verified sender domain.

## Implementation gaps and production requirements

- Smart Matching requires an exact approved skill-category match and compatible delivery mode. It ranks eligible online Providers lexicographically by completed jobs for the requested skill, experience in that skill, then distance for on-site requests. It notifies one highest-ranked Provider at a time, waits the configured response window (default 5 minutes), and advances to the next eligible Provider if no offer is submitted. A Provider's identity status does not block notification or viewing; the server-side verified-action gate blocks sending an offer until identity is verified.
- Match assignments and notifications are persisted in PostgreSQL. In-app notifications are available even without push credentials. Expo push tokens are registered from the mobile app and queued notifications are sent through Expo Push Service with retry tracking. Remote push requires an EAS project ID and valid iOS/Android push credentials; an Expo development build is required (Expo Go on Android does not support remote push). Native HarmonyOS NEXT push is not included in this Expo push path.
- On-site eligibility uses a fresh, accurate Provider GPS location and the request's search radius capped by the Provider's maximum travel distance. Remote eligibility uses the Provider's declared delivery modes. The matcher uses exact normalized skill-category matching, not semantic skill matching. The worker poller runs every 15 seconds; production can run it in the API process (the default) or in the separate worker entrypoint with the API poller disabled. Both parties can cancel an active engagement, including while a dispute is open; the dispute is closed as cancelled. The remaining cancellation policy gap is how to value and settle partial work or outstanding approved extras when a job is cancelled.
- Phone number is optional in the current registration API, and SMS/phone OTP verification is not implemented. If mobile verification remains a mandatory product rule, it must be implemented and enforced before marketplace launch.
- Confirm whether launch will use the implemented internal manual-review process or a third-party identity-verification provider. For manual review, provision trained Identity Reviewers, define review criteria and turnaround targets, and validate escalation and evidence-retention procedures. If a vendor is selected, implement its session creation, signed callback/webhook validation and result reconciliation.
- Validate staff-role provisioning, reviewer separation of duties and audit-log access; the protected reviewer endpoints and audit writes already exist.
- Confirm supported countries, evidence types and age requirements before opening registration beyond the South African ID-document flow currently supported.
- Authentication endpoints and global API rate limits are implemented. The current throttler store is in-memory; configure a shared/distributed store before running multiple API replicas, and add operational abuse monitoring.
- Email verification and password-reset flows are implemented. Confirm production SMTP, public deep-link URLs and delivery monitoring in the deployed environment.
- Account deletion is blocked while the user has an open Seeker request, active/disputed engagement, pending Provider offer or match, unsettled completed-job payment/payout, active saved PayFast card or pending card registration. Users must cancel/finish work, settle transactions and remove saved cards before deletion; this avoids orphaning live jobs and gateway tokens.
- Define POPIA-aligned purpose, retention, deletion and access policies, including the retention basis for financial and staff-audit records.
- CI now covers registration races, refresh-token rotation/reuse, action-specific identity gates, marketplace lifecycle and account-deletion safety; continue expanding integration and device-level coverage.
- The persisted welcome-email outbox and retry mechanism are implemented. Monitor delivery failures and retry exhaustion in production.
