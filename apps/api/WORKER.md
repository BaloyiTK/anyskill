# Marketplace background worker deployment

The marketplace poller is integrated into the API process by default. This is the recommended deployment when operating a single Render service or when a separate worker service is not budgeted.

## Single-service API deployment (default)

Leave `MARKETPLACE_WORKER_ENABLED` unset or set it to `true`, then run:

```sh
pnpm --filter @anyskill/api start:prod
```

Nest starts the marketplace poller in the API process. It runs the persisted matching, push-delivery, receipt and welcome-email retry cycles.

## Optional dedicated worker deployment

Only use this when a separately managed worker runtime is available. Set `MARKETPLACE_WORKER_ENABLED=false` on every API replica, deploy a worker from the same build with the same database, SMTP, Expo and other required runtime environment variables, and run:

```sh
pnpm --filter @anyskill/api start:worker
```

The worker entrypoint forces the poller on and runs the same persisted cycles. Keep at least one worker replica running when using this deployment mode. The database compare-and-set claims and row locks protect work claims across processes.

Do not set `MARKETPLACE_WORKER_ENABLED=false` on the worker service. Do not run both the API poller and a dedicated worker unless you intentionally operate both and monitor their load; the recommended configuration is one poller deployment mode at a time.

## Operational checks

- Apply Prisma migrations before deploying the new API and worker build.
- Monitor worker logs for cycle failures, retry exhaustion and SMTP/Expo errors.
- Alert when the worker process is stopped or repeatedly fails to complete cycles.
- The outbox provides durable, retryable delivery; SMTP cannot provide strict exactly-once delivery if a process crashes after the mail server accepts a message but before the database records success.
