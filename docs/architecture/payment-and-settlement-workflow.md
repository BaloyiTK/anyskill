# AnySkill payment collection and Provider withdrawals

**Gateway decision:** Paystack. The implemented integration is restricted to Paystack Test Mode. Production payments and payouts must remain disabled until merchant capabilities, operational controls and end-to-end reconciliation have been verified.

> **Important limitation:** Paystack pre-authorisation is not enabled for this merchant (the merchant test returned HTTP 403, “Preauthorization is not active for this merchant”). AnySkill therefore does not currently place an authorisation hold or provide escrow. Do not tell users that funds are held when a job starts.

## Implemented payment paths

### Card registration

- The API creates a Paystack card-only verification transaction for ZAR 1.00.
- The setup response includes Paystack's checkout/access details and the Test Mode public key for the app's Paystack flow.
- On verified success, AnySkill stores the reusable Paystack authorisation token encrypted at rest and retains only masked card metadata for display.
- AnySkill automatically requests a refund of the ZAR 1.00 verification charge.
- Card setup depends on valid Test Mode keys, the token-encryption key, a verified account email and Paystack accepting the transaction.
- A setup endpoint or UI being present does not prove the complete native registration flow works on every device. Verify setup, 3-D Secure where applicable, webhook delivery, token persistence and refund status before release.

### Customer job payment

- The current job checkout path initializes a Paystack ZAR transaction and returns Paystack's hosted checkout URL. This is not an in-app pre-authorisation.
- A separate saved-card path can charge an active reusable card after the job is marked complete and the Customer approves completion.
- The backend verifies Paystack transaction status and reference before recording payment success. Client redirects alone are not proof of payment.
- A pending checkout prevents another payment attempt until its result is reconciled.
- The Customer must have an active default saved card (or exactly one active card) for the automatic saved-card charge path. Otherwise the payment remains unresolved and the Customer must add/select a usable method.
- The current flow charges after completion approval. It does not guarantee payment before work begins and does not protect the Provider with a pre-work funds hold.

### Provider bank withdrawals

- Provider bank-account details are validated through Paystack before a transfer recipient is created.
- The Paystack recipient code is encrypted at rest. The full account number and identity-document number are not stored by this flow; only masked account details and a keyed fingerprint are retained.
- A withdrawal reserves the amount from the wallet's available balance and records a pending ledger transaction before asking Paystack to submit the transfer.
- A definitive Paystack rejection releases the reservation. A timeout, network failure or server error is ambiguous: funds remain reserved until the transfer can be verified.
- Webhook events are checked against Paystack's server-side transfer verification endpoint before wallet balances are changed.
- The marketplace worker periodically verifies older PENDING/PROCESSING withdrawals to recover missed webhooks and process restarts.
- An unknown/not-found transfer verification result is not proof that no transfer was accepted. The system must not blindly submit a second transfer; keep the amount reserved for later reconciliation/manual investigation.
- Transfer states include PENDING, PROCESSING, COMPLETED, FAILED and REVERSED. A later reversal restores the amount to the Provider's available balance.

## Product and settlement rules

- Customer payment collection and Provider withdrawal are separate financial events.
- The current product calculation is 90% of the approved final service amount for the Provider and 10% platform commission. Gateway fees must be recorded separately rather than silently changing that split.
- There is no separate call-out or assessment fee; assessment is included, and the service amount is approved labour plus approved additional work.
- Do not describe the wallet as a bank account or a guaranteed instant payout. Paystack transfer availability, limits, fees, settlement timing and recipient verification remain subject to the merchant's actual account configuration.
- Do not describe the product as escrow, a guaranteed hold, or pre-authorised payment.

## Security and reliability requirements

- Keep Paystack secret keys server-side. Never expose secret keys, raw card numbers or CVV to the app, logs, analytics or database.
- Encrypt reusable card authorisation tokens and transfer recipient codes at rest; restrict access and redact gateway responses.
- Enforce Test Mode using `PAYSTACK_MODE=test`, `sk_test_` and `pk_test_` credentials. Production keys must not be accepted by this implementation until a separately reviewed release changes the guard.
- Verify webhook signatures, transaction/transfer references, amount, currency, status and expected user/job/withdrawal association.
- Make all financial operations idempotent. Persist references before external calls and reconcile ambiguous outcomes instead of blindly retrying money movement.
- Use compare-and-set state transitions and atomic wallet/ledger transactions so duplicate webhooks cannot credit or debit balances twice.
- Keep an auditable record of payment, refund and withdrawal state transitions. Never treat a browser/app return URL as authoritative payment evidence.

## Known gaps and release gates

1. **No pre-authorisation / escrow:** Paystack pre-authorisation is not active for this merchant. Work-start payment assurance remains a product and risk gap.
2. **Card setup verification:** Test the full card setup flow on physical Android and iOS devices, including 3-D Secure, webhook handling, saved-card reuse and the automatic ZAR 1.00 refund. The endpoint returning successfully is not sufficient.
3. **Hosted checkout:** Job checkout currently returns a Paystack hosted checkout URL. A fully native job-payment experience is not implemented by this API path.
4. **Merchant test limits:** Verify ZAR currency, test transfer funding, recipient validation and transfer status behavior with Paystack's current merchant configuration.
5. **Production readiness:** No live-mode enablement is approved. Before considering it, complete a security review, reconciliation runbook, operational alerts, failure/reversal tests and end-to-end payment/payout tests with the merchant.
6. **Financial reconciliation:** Regularly compare AnySkill wallet/ledger records with Paystack transactions, refunds and transfers. Ambiguous outcomes must be investigated without duplicate charges or transfers.

## Explicitly not implemented

- PayGate or PayFast payment integration.
- Pre-authorisation, incremental authorisation, delayed capture or escrow.
- A guaranteed hold of Customer funds before work starts.
- Live-mode payment or payout operation.
- Automatic resubmission of an ambiguous Paystack transfer.
