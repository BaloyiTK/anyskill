import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, createHash, createHmac } from "node:crypto";
import { PaystackService } from "../dist/marketplace/paystack.service.js";
import { ProviderPayoutService } from "../dist/marketplace/provider-payout.service.js";
import { MarketplaceController } from "../dist/marketplace/marketplace.controller.js";

const ENV_KEYS = ["PAYSTACK_MODE", "PAYSTACK_SECRET_KEY", "PAYSTACK_PUBLIC_KEY", "PAYSTACK_PUBLIC_API_URL", "PAYSTACK_TOKEN_ENCRYPTION_KEY"];

function withPaystackEnv(overrides, run) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  Object.assign(process.env, overrides);
  return Promise.resolve().then(run).finally(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function jsonResponse(data, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => ({ status: ok, data }) };
}

function mockFetch(t, implementation) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  t.after(() => { globalThis.fetch = original; });
}

const baseEnv = {
  PAYSTACK_MODE: "test",
  PAYSTACK_SECRET_KEY: "sk_test_anyskill_unit_test_key",
  PAYSTACK_PUBLIC_KEY: "pk_test_anyskill_unit_test_key",
  PAYSTACK_PUBLIC_API_URL: "https://api.anyskill.test",
};

test("Paystack configuration fails closed outside Test Mode", async () => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_MODE: "live", PAYSTACK_SECRET_KEY: "sk_live_not_allowed" }, () => {
    const service = new PaystackService({});
    assert.throws(() => service.config(), (error) => error.getStatus?.() === 503);
  });
});

test("Paystack checkout initializes a ZAR transaction using the exact job amount and reference", async (t) => {
  await withPaystackEnv(baseEnv, async () => {
    let providerPayload;
    mockFetch(t, async (url, options) => {
      assert.equal(url, "https://api.paystack.co/transaction/initialize");
      providerPayload = JSON.parse(options.body);
      return jsonResponse({
        authorization_url: "https://checkout.paystack.com/test-session",
        access_code: "access-test",
        reference: providerPayload.reference,
      });
    });

    const amount = { toFixed: () => "123.45", valueOf: () => 123.45 };
    const calls = [];
    const prisma = {
      jobEngagement: {
        findUnique: async () => ({
          id: "engagement-1", seekerId: "customer-1", providerId: "provider-1",
          status: "COMPLETED", paymentStatus: "UNPAID", finalAmountDue: amount,
          request: { seeker: { email: "customer@example.test" } },
        }),
      },
      paystackCheckout: { findFirst: async () => null },
      $transaction: async (callback) => callback({
        paystackCheckout: { create: async ({ data }) => ({ ...data, id: "checkout-1", createdAt: new Date() }) },
        jobEngagement: { updateMany: async (args) => { calls.push(args); return { count: 1 }; } },
      }),
    };

    const result = await new PaystackService(prisma).createJobCheckout("customer-1", "request-1", false);
    assert.equal(providerPayload.amount, 12345);
    assert.equal(providerPayload.currency, "ZAR");
    assert.equal(providerPayload.email, "customer@example.test");
    assert.equal(providerPayload.metadata.engagementId, "engagement-1");
    assert.equal(result.amount, "123.45");
    assert.equal(result.mode, "PAYSTACK_TEST");
    assert.match(result.reference, /^AS-JOB-[a-f0-9]+$/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].data.paymentStatus, "PAYSTACK_PENDING");
  });
});

test("Paystack checkout rejects a reference mismatch returned by initialization", async (t) => {
  await withPaystackEnv(baseEnv, async () => {
    mockFetch(t, async () => jsonResponse({
      authorization_url: "https://checkout.paystack.com/test-session",
      access_code: "access-test",
      reference: "different-reference",
    }));
    const service = new PaystackService({});
    await assert.rejects(
      service.initializeTransaction({
        email: "customer@example.test", amountCents: 1000, reference: "expected-reference",
        callbackUrl: "https://api.anyskill.test/callback", metadata: {},
      }),
      (error) => error.getStatus?.() === 502,
    );
  });
});

test("transaction verification rejects a provider response for a different reference", async (t) => {
  await withPaystackEnv(baseEnv, async () => {
    mockFetch(t, async () => jsonResponse({
      id: 77, status: "success", reference: "other-reference", amount: 1000, currency: "ZAR",
    }));
    await assert.rejects(
      new PaystackService({}).verifyTransaction("expected-reference"),
      (error) => error.getStatus?.() === 403,
    );
  });
});

test("webhook rejects missing raw body, missing signature and invalid HMAC", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const service = new PaystackService({});
    const body = Buffer.from(JSON.stringify({ event: "unhandled.event", data: {} }));
    await assert.rejects(service.handleWebhook(undefined, "signature", {}), (error) => error.getStatus?.() === 403);
    await assert.rejects(service.handleWebhook(body, undefined, {}), (error) => error.getStatus?.() === 403);
    await assert.rejects(service.handleWebhook(body, "00".repeat(64), {}), (error) => error.getStatus?.() === 403);
  });
});

test("webhook acknowledges a valid signature without processing unknown event types", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const body = Buffer.from(JSON.stringify({ event: "unhandled.event", data: {} }));
    const signature = createHmac("sha512", baseEnv.PAYSTACK_SECRET_KEY).update(body).digest("hex");
    const result = await new PaystackService({}).handleWebhook(body, signature, JSON.parse(body.toString("utf8")));
    assert.deepEqual(result, { received: true });
  });
});

test("duplicate refund creation recovers the existing refund by its reference", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    const calls = [];
    mockFetch(t, async (url, options) => {
      calls.push({ url, method: options.method, body: options.body });
      if (options.method === "POST") return jsonResponse({ message: "duplicate refund reference" }, { ok: false, status: 409 });
      return jsonResponse([{ id: 91, status: "pending", reference: "AS-REFUND-setup-1" }]);
    });
    const refund = await new PaystackService({}).createOrRecoverRefund(
      "AS-REFUND-setup-1", "card-reference-1", 100, "ZAR",
    );
    assert.equal(refund.id, 91);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, "POST");
    assert.match(calls[1].url, /\/refund\?reference=AS-REFUND-setup-1$/);
  });
});

test("stale pending card setup is verified and replaced instead of reopening its old checkout URL", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    const calls = [];
    mockFetch(t, async (url, options) => {
      calls.push({ url, method: options.method, body: options.body });
      if (url.includes("/transaction/verify/")) {
        return jsonResponse({ id: 88, status: "abandoned", reference: "old-card-ref", amount: 100, currency: "ZAR" });
      }
      const payload = JSON.parse(options.body);
      return jsonResponse({
        authorization_url: "https://checkout.paystack.com/fresh-session",
        access_code: "fresh-access",
        reference: payload.reference,
      });
    });
    const updates = [];
    const created = [];
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test", emailVerifiedAt: new Date() }) },
      paystackCardSetup: {
        findFirst: async () => ({ id: "old-setup", userId: "customer-1", reference: "old-card-ref", status: "PENDING", authorizationUrl: "https://checkout.paystack.com/expired-session" }),
        updateMany: async (args) => { updates.push(args); return { count: 1 }; },
        create: async ({ data }) => { const row = { ...data, id: "new-setup" }; created.push(row); return row; },
        update: async () => {},
      },
      savedPaymentMethod: { findFirst: async () => null },
    };
    const result = await new PaystackService(prisma).createSavedCardSetup("customer-1");
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /transaction\/verify\/old-card-ref$/);
    assert.equal(calls[1].url, "https://api.paystack.co/transaction/initialize");
    assert.equal(result.checkoutUrl, "https://checkout.paystack.com/fresh-session");
    assert.notEqual(result.reference, "old-card-ref");
    assert.equal(created.length, 1);
    assert.equal(updates[0].data.status, "FAILED");
  });
});

test("successful card verification always starts a refund and never saves a card without reusable authorization", async (t) => {
  await withPaystackEnv(baseEnv, async () => {
    const updates = [];
    const calls = [];
    mockFetch(t, async (url, options) => {
      calls.push({ url, method: options.method, body: options.body });
      return jsonResponse({ id: 101, status: "pending", reference: "refund-reference" });
    });
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test" }) },
      paystackCardSetup: { updateMany: async (args) => { updates.push(args); return { count: 1 }; } },
      $transaction: async () => { throw new Error("A card must not be saved without reusable authorization."); },
    };
    await new PaystackService(prisma).completeCardSetup(
      { id: "setup-1", userId: "customer-1", reference: "card-reference-12345678901234567890123456789012", status: "PENDING", consentAt: new Date() },
      { id: 101, status: "success", reference: "card-reference-12345678901234567890123456789012", amount: 100, currency: "ZAR", customer: { email: "customer@example.test" } },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].url, "https://api.paystack.co/refund");
    assert.equal(JSON.parse(calls[0].body).amount, 100);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].data.status, "REFUND_PENDING");
    assert.match(updates[0].data.failureReason, /No card was saved/);
  });
});

test("saved-card authorization is encrypted before persistence", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    mockFetch(t, async () => jsonResponse({ id: 102, status: "pending", reference: "refund-reference" }));
    let saved;
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test" }) },
      $transaction: async (callback) => callback({
        paystackCardSetup: { updateMany: async () => ({ count: 1 }) },
        savedPaymentMethod: {
          findUnique: async () => null,
          count: async () => 0,
          create: async ({ data }) => { saved = data; },
        },
      }),
    };
    await new PaystackService(prisma).completeCardSetup(
      { id: "setup-2", userId: "customer-2", reference: "card-reference-2", status: "PENDING", consentAt: new Date() },
      {
        id: 102, status: "success", reference: "card-reference-2", amount: 100, currency: "ZAR",
        customer: { email: "customer@example.test" },
        authorization: { authorization_code: "AUTHORIZATION-PLAINTEXT", reusable: true, signature: "card-signature", brand: "visa", last4: "4242" },
      },
    );
    assert.ok(saved);
    assert.notEqual(saved.encryptedToken, "AUTHORIZATION-PLAINTEXT");
    assert.ok(saved.tokenIv);
    assert.ok(saved.tokenAuthTag);
    assert.equal(saved.lastFour, "4242");
    assert.equal(saved.isDefault, true);
    assert.equal(saved.status, undefined, "ACTIVE is supplied by the Prisma schema default");
  });
});


function decimal(value) {
  const number = Number(value);
  return {
    toString: () => number.toFixed(2),
    toFixed: (places = 2) => number.toFixed(places),
    valueOf: () => number,
    equals: (other) => number === Number(other),
    mul: (factor) => decimal(number * Number(factor)),
    minus: (other) => decimal(number - Number(other)),
    toDecimalPlaces: (places) => decimal(Number(number.toFixed(places))),
  };
}

function paymentPrisma({ claimCount = 1, paidCount = 1, jobOverrides = {} } = {}) {
  const calls = { checkoutClaims: [], jobUpdates: [], financialUpserts: [], walletUpserts: [], walletCredits: [], jobReads: 0 };
  const job = {
    id: "engagement-1", seekerId: "customer-1", providerId: "provider-1", status: "COMPLETED",
    paymentStatus: "PAYSTACK_PENDING", finalAmountDue: decimal(123.45),
    ...jobOverrides,
  };
  const prisma = {
    $transaction: async (callback) => callback({
      paystackCheckout: {
        updateMany: async (args) => { calls.checkoutClaims.push(args); return { count: claimCount }; },
      },
      jobEngagement: {
        findUnique: async () => { calls.jobReads++; return job; },
        updateMany: async (args) => { calls.jobUpdates.push(args); return { count: paidCount }; },
      },
      jobFinancialTransaction: {
        upsert: async (args) => { calls.financialUpserts.push(args); },
      },
      providerWallet: {
        upsert: async (args) => { calls.walletUpserts.push(args); return { id: "wallet-1", availableBalance: decimal(111.11) }; },
      },
      providerWalletTransaction: {
        create: async (args) => { calls.walletCredits.push(args); },
      },
    }),
  };
  return { prisma, calls, job };
}

test("verified job payment writes the paid state and three balanced financial records", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const { prisma, calls } = paymentPrisma();
    const service = new PaystackService(prisma);
    await service.completeJobPayment(
      { id: "checkout-1", userId: "customer-1", engagementId: "engagement-1", reference: "job-ref", amount: decimal(123.45), createdAt: new Date() },
      { id: 500, status: "success", reference: "job-ref", amount: 12345, currency: "ZAR" },
    );
    assert.equal(calls.checkoutClaims.length, 1);
    assert.equal(calls.jobUpdates.length, 1);
    assert.equal(calls.jobUpdates[0].data.paymentStatus, "PAYSTACK_PAID");
    assert.equal(calls.jobUpdates[0].data.providerPayoutStatus, "WALLET_CREDITED");
    assert.equal(calls.walletUpserts.length, 1);
    assert.equal(calls.walletCredits.length, 1);
    assert.equal(calls.walletCredits[0].data.type, "JOB_EARNING");
    assert.equal(calls.walletCredits[0].data.idempotencyKey, "job-earning:engagement-1");
    assert.equal(calls.financialUpserts.length, 3);
    const amounts = Object.fromEntries(calls.financialUpserts.map((entry) => [
      entry.where.engagementId_transactionType.transactionType,
      Number(entry.create.amount),
    ]));
    assert.equal(amounts.SEEKER_PAYMENT, 123.45);
    assert.equal(amounts.PROVIDER_PAYOUT, 111.11);
    assert.equal(amounts.PLATFORM_COMMISSION, 12.34);
  });
});

test("verified job payment rejects incorrect amount and currency before writing records", async () => {
  await withPaystackEnv(baseEnv, async () => {
    for (const transaction of [
      { id: 501, status: "success", reference: "job-ref", amount: 12344, currency: "ZAR" },
      { id: 502, status: "success", reference: "job-ref", amount: 12345, currency: "USD" },
      { id: 503, status: "failed", reference: "job-ref", amount: 12345, currency: "ZAR" },
    ]) {
      const { prisma, calls } = paymentPrisma();
      await assert.rejects(
        new PaystackService(prisma).completeJobPayment(
          { id: "checkout-1", userId: "customer-1", engagementId: "engagement-1", reference: "job-ref", amount: decimal(123.45), createdAt: new Date() },
          transaction,
        ),
        (error) => error.getStatus?.() === 400,
      );
      assert.equal(calls.checkoutClaims.length, 0);
      assert.equal(calls.financialUpserts.length, 0);
    }
  });
});

test("replayed successful-payment processing is idempotent after checkout is claimed", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const { prisma, calls } = paymentPrisma({ claimCount: 0 });
    await new PaystackService(prisma).completeJobPayment(
      { id: "checkout-1", userId: "customer-1", engagementId: "engagement-1", reference: "job-ref", amount: decimal(123.45), createdAt: new Date() },
      { id: 500, status: "success", reference: "job-ref", amount: 12345, currency: "ZAR" },
    );
    assert.equal(calls.checkoutClaims.length, 1);
    assert.equal(calls.jobReads, 0);
    assert.equal(calls.jobUpdates.length, 0);
    assert.equal(calls.financialUpserts.length, 0);
  });
});

test("failed checkout releases the payment reservation only once", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const calls = [];
    const prisma = {
      $transaction: async (callback) => callback({
        paystackCheckout: { updateMany: async () => { calls.push("claim"); return { count: 1 }; } },
        jobEngagement: { updateMany: async (args) => { calls.push(args); return { count: 1 }; } },
        jobFinancialTransaction: { updateMany: async (args) => { calls.push(args); return { count: 1 }; } },
      }),
    };
    await new PaystackService(prisma).releaseFailedCheckout("checkout-1", "engagement-1", "Paystack declined.");
    assert.equal(calls[0], "claim");
    assert.equal(calls[1].data.paymentStatus, "UNPAID");
    assert.equal(calls[2].data.status, "FAILED");
    assert.equal(calls[2].where.transactionType, "SEEKER_PAYMENT");
  });
});

test("duplicate charge.success webhooks cannot create duplicate financial records", async (t) => {
  await withPaystackEnv(baseEnv, async () => {
    const body = Buffer.from(JSON.stringify({ event: "charge.success", data: { reference: "job-ref" } }));
    const signature = createHmac("sha512", baseEnv.PAYSTACK_SECRET_KEY).update(body).digest("hex");
    mockFetch(t, async () => jsonResponse({
      id: 500, status: "success", reference: "job-ref", amount: 12345, currency: "ZAR",
    }));
    let claims = 0;
    let jobReads = 0;
    const prisma = {
      paystackCardSetup: { findUnique: async () => null },
      paystackCheckout: {
        findUnique: async () => ({
          id: "checkout-1", userId: "customer-1", engagementId: "engagement-1",
          reference: "job-ref", amount: decimal(123.45), createdAt: new Date(),
        }),
        updateMany: async () => { claims++; return { count: 0 }; },
      },
      $transaction: async (callback) => callback({
        paystackCheckout: { updateMany: async () => { claims++; return { count: 0 }; } },
        jobEngagement: { findUnique: async () => { jobReads++; return null; } },
        jobFinancialTransaction: { upsert: async () => { throw new Error("Duplicate financial record attempted."); } },
      }),
    };
    const service = new PaystackService(prisma);
    await service.handleWebhook(body, signature, JSON.parse(body.toString("utf8")));
    await service.handleWebhook(body, signature, JSON.parse(body.toString("utf8")));
    assert.equal(claims, 2);
    assert.equal(jobReads, 0);
  });
});


function encryptedAuthorization(token, secret = "test-encryption-key-with-at-least-32-characters") {
  const key = createHash("sha256").update(secret, "utf8").digest();
  const iv = Buffer.alloc(12, 7);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return {
    encryptedToken: encrypted.toString("base64"),
    tokenIv: iv.toString("hex"),
    tokenAuthTag: cipher.getAuthTag().toString("hex"),
  };
}

function savedCardPrisma({ ownerId = "customer-1", paymentStatus = "UNPAID" } = {}) {
  const calls = { chargeBodies: [], checkoutCreates: [], jobUpdates: [], financialUpserts: [], releaseCalls: 0, savedCardReads: 0 };
  const job = {
    id: "engagement-1", seekerId: ownerId, providerId: "provider-1", status: "COMPLETED",
    paymentStatus, finalAmountDue: decimal(123.45),
    request: { seeker: { email: "customer@example.test" } },
  };
  const method = {
    id: "card-1", userId: ownerId, provider: "PAYSTACK", status: "ACTIVE",
    customerEmail: "customer@example.test", ...encryptedAuthorization("AUTHORIZATION-CODE"),
  };
  const prisma = {
    jobEngagement: { findUnique: async () => job },
    savedPaymentMethod: { findFirst: async (args) => {
      calls.savedCardReads++;
      return args.where.userId === ownerId ? method : null;
    } },
    $transaction: async (callback) => callback({
      paystackCheckout: {
        create: async ({ data }) => { calls.checkoutCreates.push(data); return { ...data, id: "checkout-new", createdAt: new Date() }; },
        updateMany: async () => ({ count: 1 }),
      },
      jobEngagement: {
        updateMany: async (args) => {
          calls.jobUpdates.push(args);
          if (args.data.paymentStatus === "PAYSTACK_PENDING") job.paymentStatus = "PAYSTACK_PENDING";
          if (args.data.paymentStatus === "UNPAID") job.paymentStatus = "UNPAID";
          if (args.data.paymentStatus === "PAYSTACK_PAID") job.paymentStatus = "PAYSTACK_PAID";
          return { count: 1 };
        },
        findUnique: async () => job,
      },
      jobFinancialTransaction: {
        upsert: async (args) => { calls.financialUpserts.push(args); },
        updateMany: async () => { calls.releaseCalls++; return { count: 1 }; },
      },
      providerWallet: {
        upsert: async () => ({ id: "wallet-1", availableBalance: decimal(111.11) }),
      },
      providerWalletTransaction: { create: async () => {} },
    }),
  };
  return { prisma, calls, job };
}

test("saved-card charge verifies success before marking the job paid", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    const { prisma, calls } = savedCardPrisma();
    let chargeReference;
    mockFetch(t, async (url, options) => {
      if (url.endsWith("/transaction/charge_authorization")) {
        const body = JSON.parse(options.body);
        calls.chargeBodies.push(body);
        chargeReference = body.reference;
        return jsonResponse({ id: 600, status: "success", reference: body.reference, amount: 12345, currency: "ZAR" });
      }
      if (url.includes("/transaction/verify/")) {
        return jsonResponse({ id: 600, status: "success", reference: chargeReference, amount: 12345, currency: "ZAR" });
      }
      throw new Error("Unexpected Paystack endpoint: " + url);
    });
    const service = new PaystackService(prisma);
    const result = await service.chargeSavedCard("customer-1", "request-1", "card-1");
    assert.equal(calls.chargeBodies.length, 1);
    assert.equal(calls.chargeBodies[0].authorization_code, "AUTHORIZATION-CODE");
    assert.equal(calls.chargeBodies[0].amount, 12345);
    assert.equal(calls.chargeBodies[0].currency, "ZAR");
    assert.equal(result.status, "COMPLETE");
    assert.equal(calls.jobUpdates.at(-1).data.paymentStatus, "PAYSTACK_PAID");
    assert.equal(calls.financialUpserts.length, 3);
  });
});

test("saved-card decline releases the reservation and leaves the job unpaid", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    const { prisma, calls } = savedCardPrisma();
    mockFetch(t, async (url, options) => {
      if (url.endsWith("/transaction/charge_authorization")) {
        const body = JSON.parse(options.body);
        return jsonResponse({ id: 601, status: "failed", reference: body.reference, amount: 12345, currency: "ZAR" });
      }
      if (url.includes("/transaction/verify/")) {
        const reference = decodeURIComponent(url.split("/").pop());
        return jsonResponse({ id: 601, status: "failed", reference, amount: 12345, currency: "ZAR" });
      }
      throw new Error("Unexpected Paystack endpoint: " + url);
    });
    await assert.rejects(
      new PaystackService(prisma).chargeSavedCard("customer-1", "request-1", "card-1"),
      (error) => error.getStatus?.() === 502,
    );
    assert.equal(calls.checkoutCreates.length, 1);
    assert.equal(calls.jobUpdates.at(-1).data.paymentStatus, "UNPAID");
    assert.equal(calls.releaseCalls, 1);
  });
});

test("ambiguous saved-card charge timeout remains pending and is not retried or released", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    const { prisma, calls } = savedCardPrisma();
    let fetchCalls = 0;
    mockFetch(t, async () => { fetchCalls++; throw new Error("simulated network timeout"); });
    const result = await new PaystackService(prisma).chargeSavedCard("customer-1", "request-1", "card-1");
    assert.equal(result.status, "PENDING_CONFIRMATION");
    assert.equal(fetchCalls, 2, "one charge attempt followed by one verification attempt");
    assert.equal(calls.checkoutCreates.length, 1);
    assert.equal(calls.releaseCalls, 0);
    assert.equal(calls.jobUpdates[0].data.paymentStatus, "PAYSTACK_PENDING");
  });
});

test("saved-card charge cannot be initiated by a different customer", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    const { prisma, calls } = savedCardPrisma({ ownerId: "real-owner" });
    mockFetch(t, async () => { throw new Error("Paystack must not be called for an unauthorized customer"); });
    await assert.rejects(
      new PaystackService(prisma).chargeSavedCard("attacker", "request-1", "card-1"),
      (error) => error.getStatus?.() === 403,
    );
    assert.equal(calls.savedCardReads, 0);
    assert.equal(calls.checkoutCreates.length, 0);
  });
});


test("refund.processed webhook records completion against the refund reference", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const body = Buffer.from(JSON.stringify({ event: "refund.processed", data: { refund_reference: "refund-1" } }));
    const signature = createHmac("sha512", baseEnv.PAYSTACK_SECRET_KEY).update(body).digest("hex");
    let update;
    const prisma = { paystackCardSetup: { updateMany: async (args) => { update = args; return { count: 1 }; } } };
    const result = await new PaystackService(prisma).handleWebhook(body, signature, JSON.parse(body.toString("utf8")));
    assert.deepEqual(result, { received: true });
    assert.deepEqual(update.where, { OR: [{ refundReference: "refund-1" }] });
    assert.equal(update.data.refundStatus, "PROCESSED");
    assert.ok(update.data.refundProcessedAt instanceof Date);
  });
});

test("refund.failed webhook flags the card setup for attention", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const body = Buffer.from(JSON.stringify({ event: "refund.failed", data: { transaction_reference: "card-ref-1" } }));
    const signature = createHmac("sha512", baseEnv.PAYSTACK_SECRET_KEY).update(body).digest("hex");
    let update;
    const prisma = { paystackCardSetup: { updateMany: async (args) => { update = args; return { count: 1 }; } } };
    await new PaystackService(prisma).handleWebhook(body, signature, JSON.parse(body.toString("utf8")));
    assert.deepEqual(update.where, { OR: [{ reference: "card-ref-1" }] });
    assert.equal(update.data.refundStatus, "FAILED");
    assert.match(update.data.failureReason, /requires attention/);
  });
});

test("refund.pending webhook preserves a pending refund without marking it processed", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const body = Buffer.from(JSON.stringify({ event: "refund.pending", data: { refund_reference: "refund-2" } }));
    const signature = createHmac("sha512", baseEnv.PAYSTACK_SECRET_KEY).update(body).digest("hex");
    let update;
    const prisma = { paystackCardSetup: { updateMany: async (args) => { update = args; return { count: 1 }; } } };
    await new PaystackService(prisma).handleWebhook(body, signature, JSON.parse(body.toString("utf8")));
    assert.equal(update.data.refundStatus, "PENDING");
    assert.equal("refundProcessedAt" in update.data, false);
    assert.equal("failureReason" in update.data, false);
  });
});

test("replayed refund.processed webhook repeats only the idempotent status update", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const body = Buffer.from(JSON.stringify({ event: "refund.processed", data: { refund_reference: "refund-3" } }));
    const signature = createHmac("sha512", baseEnv.PAYSTACK_SECRET_KEY).update(body).digest("hex");
    const updates = [];
    const prisma = { paystackCardSetup: { updateMany: async (args) => { updates.push(args); return { count: 1 }; } } };
    const service = new PaystackService(prisma);
    const event = JSON.parse(body.toString("utf8"));
    await service.handleWebhook(body, signature, event);
    await service.handleWebhook(body, signature, event);
    assert.equal(updates.length, 2);
    assert.ok(updates.every((item) => item.data.refundStatus === "PROCESSED"));
    assert.ok(updates.every((item) => item.where.OR[0].refundReference === "refund-3"));
  });
});


test("customer can set only their own active Paystack card as default", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const calls = [];
    const prisma = {
      savedPaymentMethod: {
        findFirst: async ({ where }) => where.userId === "customer-1" && where.id === "card-1" ? { id: "card-1" } : null,
        updateMany: async (args) => { calls.push(["clear-defaults", args]); return { count: 1 }; },
        update: async (args) => { calls.push(["set-default", args]); },
        findMany: async () => [{ id: "card-1", isDefault: true }],
      },
      $transaction: async (callback) => callback({
        savedPaymentMethod: {
          updateMany: async (args) => { calls.push(["clear-defaults", args]); return { count: 1 }; },
          update: async (args) => { calls.push(["set-default", args]); },
        },
      }),
    };
    const result = await new PaystackService(prisma).setDefaultSavedPaymentMethod("customer-1", "card-1");
    assert.deepEqual(calls[0], ["clear-defaults", {
      where: { userId: "customer-1", provider: "PAYSTACK", status: "ACTIVE" },
      data: { isDefault: false },
    }]);
    assert.deepEqual(calls[1], ["set-default", { where: { id: "card-1" }, data: { isDefault: true } }]);
    assert.equal(result.paymentMethods[0].isDefault, true);
  });
});

test("customer can remove their own active Paystack card", async () => {
  await withPaystackEnv(baseEnv, async () => {
    let update;
    const prisma = {
      savedPaymentMethod: {
        findFirst: async ({ where }) => where.userId === "customer-1" ? { id: "card-1" } : null,
        update: async (args) => { update = args; },
      },
    };
    const result = await new PaystackService(prisma).removeSavedPaymentMethod("customer-1", "card-1");
    assert.deepEqual(update, { where: { id: "card-1" }, data: { status: "REVOKED", isDefault: false } });
    assert.deepEqual(result, { success: true });
  });
});

test("customer cannot set default or remove another customer's saved card", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const prisma = { savedPaymentMethod: { findFirst: async () => null } };
    const service = new PaystackService(prisma);
    await assert.rejects(service.setDefaultSavedPaymentMethod("attacker", "victim-card"), (error) => error.getStatus?.() === 404);
    await assert.rejects(service.removeSavedPaymentMethod("attacker", "victim-card"), (error) => error.getStatus?.() === 404);
  });
});


test("card setup requires a verified AnySkill email before creating a verification session", async () => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    let creates = 0;
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test", emailVerifiedAt: null }) },
      paystackCardSetup: { create: async () => { creates++; } },
    };
    await assert.rejects(
      new PaystackService(prisma).createSavedCardSetup("customer-1"),
      (error) => error.getStatus?.() === 400,
    );
    assert.equal(creates, 0);
  });
});

test("repeated card setup request does not reopen an unverified pending checkout", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    mockFetch(t, async (url) => {
      assert.match(url, /transaction\/verify\/AS-CARD-existing$/);
      return jsonResponse({ id: 99, status: "pending", reference: "AS-CARD-existing", amount: 100, currency: "ZAR" });
    });
    let creates = 0;
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test", emailVerifiedAt: new Date() }) },
      paystackCardSetup: {
        findFirst: async () => ({ id: "setup-1", reference: "AS-CARD-existing", status: "PENDING", authorizationUrl: "https://checkout.paystack.com/existing" }),
        create: async () => { creates++; },
      },
      savedPaymentMethod: { findFirst: async () => null },
    };
    await assert.rejects(
      new PaystackService(prisma).createSavedCardSetup("customer-1"),
      (error) => error.getStatus?.() === 409 && /still processing/.test(error.message),
    );
    assert.equal(creates, 0);
  });
});

test("new saved-card setup returns native PaymentSheet credentials and restricts checkout to card", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    let providerPayload;
    mockFetch(t, async (url, options) => {
      assert.equal(url, "https://api.paystack.co/transaction/initialize");
      providerPayload = JSON.parse(options.body);
      return jsonResponse({
        authorization_url: "https://checkout.paystack.com/native-session",
        access_code: "native-access-code",
        reference: providerPayload.reference,
      });
    });
    const updates = [];
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test", emailVerifiedAt: new Date() }) },
      paystackCardSetup: {
        findFirst: async () => null,
        create: async ({ data }) => ({ id: "setup-native", ...data }),
        update: async (args) => { updates.push(args); },
      },
    };

    const result = await new PaystackService(prisma).createSavedCardSetup("customer-1");
    assert.deepEqual(providerPayload.channels, ["card"]);
    assert.equal(result.accessCode, "native-access-code");
    assert.equal(result.publicKey, "pk_test_anyskill_unit_test_key");
    assert.equal(result.checkoutUrl, "https://checkout.paystack.com/native-session");
    assert.equal(result.reference, providerPayload.reference);
    assert.equal(updates[0].data.authorizationUrl, "https://checkout.paystack.com/native-session");
  });
});

test("card setup initialization failure marks the pending setup failed", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    const updates = [];
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test", emailVerifiedAt: new Date() }) },
      paystackCardSetup: {
        findFirst: async () => null,
        create: async ({ data }) => ({ id: "setup-new", ...data }),
        update: async (args) => { updates.push(args); },
      },
    };
    mockFetch(t, async () => jsonResponse({ authorization_url: "https://checkout.paystack.com/session", access_code: "access", reference: "mismatched-ref" }));
    await assert.rejects(new PaystackService(prisma).createSavedCardSetup("customer-1"));
    assert.equal(updates.length, 1);
    assert.equal(updates[0].where.id, "setup-new");
    assert.equal(updates[0].data.status, "FAILED");
    assert.match(updates[0].data.failureReason, /Could not initialize/);
  });
});


test("registering an already-linked Paystack authorization updates the existing card instead of duplicating it", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    mockFetch(t, async () => jsonResponse({ id: 777, status: "pending", reference: "refund-duplicate" }));
    const updates = [];
    let creates = 0;
    const prisma = {
      user: { findUnique: async () => ({ email: "customer@example.test" }) },
      $transaction: async (callback) => callback({
        paystackCardSetup: { updateMany: async () => ({ count: 1 }) },
        savedPaymentMethod: {
          findUnique: async () => ({ id: "saved-card-existing", userId: "customer-1", isDefault: true, cardBrand: "visa", lastFour: "1111" }),
          count: async () => 1,
          update: async (args) => { updates.push(args); },
          create: async () => { creates++; },
        },
      }),
    };
    await new PaystackService(prisma).completeCardSetup(
      { id: "setup-duplicate", userId: "customer-1", reference: "card-duplicate", status: "PENDING", consentAt: new Date() },
      {
        id: 777, status: "success", reference: "card-duplicate", amount: 100, currency: "ZAR",
        customer: { email: "customer@example.test" },
        authorization: { authorization_code: "AUTHORIZATION-REUSED", reusable: true, signature: "same-card-signature", brand: "visa", last4: "4242" },
      },
    );
    assert.equal(creates, 0);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].where.id, "saved-card-existing");
    assert.equal(updates[0].data.lastFour, "4242");
    assert.equal(updates[0].data.isDefault, true);
    assert.notEqual(updates[0].data.encryptedToken, "AUTHORIZATION-REUSED");
  });
});

test("the same Paystack test card can be saved independently by separate AnySkill accounts", async (t) => {
  await withPaystackEnv({ ...baseEnv, PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters" }, async () => {
    mockFetch(t, async () => jsonResponse({ id: 778, status: "pending", reference: "refund-cross-account" }));
    let lookup;
    let saved;
    const prisma = {
      user: { findUnique: async () => ({ email: "new-owner@example.test" }) },
      $transaction: async (callback) => callback({
        paystackCardSetup: { updateMany: async () => ({ count: 1 }) },
        savedPaymentMethod: {
          findUnique: async (args) => { lookup = args; return null; },
          count: async () => 0,
          create: async ({ data }) => { saved = data; },
        },
      }),
    };
    await new PaystackService(prisma).completeCardSetup(
      { id: "setup-cross-account", userId: "customer-1", reference: "card-cross-account", status: "PENDING", consentAt: new Date() },
      {
        id: 778, status: "success", reference: "card-cross-account", amount: 100, currency: "ZAR",
        customer: { email: "new-owner@example.test" },
        authorization: { authorization_code: "AUTHORIZATION-REUSED", reusable: true, signature: "same-test-card-signature", brand: "visa", last4: "4242" },
      },
    );
    assert.ok(lookup.where.tokenHash);
    assert.ok(saved);
    assert.equal(saved.userId, "customer-1");
    assert.notEqual(saved.tokenHash, createHash("sha256").update("same-test-card-signature", "utf8").digest("hex"));
    assert.notEqual(saved.encryptedToken, "AUTHORIZATION-REUSED");
  });
});


test("verified payment does not credit the provider wallet when the job payment-state claim loses a race", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const { prisma, calls } = paymentPrisma({ paidCount: 0 });
    await assert.rejects(
      new PaystackService(prisma).completeJobPayment(
        { id: "checkout-1", userId: "customer-1", engagementId: "engagement-1", reference: "job-ref", amount: decimal(123.45), createdAt: new Date() },
        { id: 504, status: "success", reference: "job-ref", amount: 12345, currency: "ZAR" },
      ),
      (error) => error.getStatus?.() === 409,
    );
    assert.equal(calls.checkoutClaims.length, 1);
    assert.equal(calls.jobUpdates.length, 1);
    assert.equal(calls.walletUpserts.length, 0);
    assert.equal(calls.walletCredits.length, 0);
    assert.equal(calls.financialUpserts.length, 0);
  });
});

test("verified payment cannot credit a wallet when the engagement belongs to a different customer", async () => {
  await withPaystackEnv(baseEnv, async () => {
    const { prisma, calls } = paymentPrisma({ jobOverrides: { seekerId: "different-customer" } });
    await assert.rejects(
      new PaystackService(prisma).completeJobPayment(
        { id: "checkout-1", userId: "customer-1", engagementId: "engagement-1", reference: "job-ref", amount: decimal(123.45), createdAt: new Date() },
        { id: 505, status: "success", reference: "job-ref", amount: 12345, currency: "ZAR" },
      ),
      (error) => error.getStatus?.() === 409,
    );
    assert.equal(calls.walletUpserts.length, 0);
    assert.equal(calls.walletCredits.length, 0);
    assert.equal(calls.financialUpserts.length, 0);
  });
});


const payoutEnv = {
  ...baseEnv,
  PAYSTACK_TOKEN_ENCRYPTION_KEY: "test-encryption-key-with-at-least-32-characters",
};

test("South African bank account validation uses Paystack verification flags and creates a recipient", async (t) => {
  await withPaystackEnv(payoutEnv, async () => {
    const calls = [];
    let saved;
    mockFetch(t, async (url, options) => {
      calls.push({ url, method: options.method, body: options.body });
      if (url.endsWith("/bank?currency=ZAR&enabled_for_verification=true")) {
        return jsonResponse([{ name: "Example South African Bank", code: "632005" }]);
      }
      if (url.endsWith("/bank/validate")) {
        return jsonResponse({
          verified: true, verificationMessage: "Account is verified successfully",
          accountHolderMatch: true, accountAcceptsCredits: true, accountOpen: true,
          accountAcceptsDebits: true, accountOpenForMoreThanThreeMonths: true,
        });
      }
      if (url.endsWith("/transferrecipient")) return jsonResponse({ recipient_code: "RCP_test_123" });
      throw new Error("Unexpected Paystack endpoint: " + url);
    });
    const prisma = {
      providerBankAccount: {
        findFirst: async () => null,
        create: async ({ data }) => { saved = data; return { id: "bank-account-1", ...data }; },
      },
    };
    const result = await new ProviderPayoutService(prisma).addBankAccount("provider-1", {
      bankCode: "632005", bankName: "Example South African Bank", accountName: "Ann Bron",
      accountNumber: "0123456789", documentType: "identityNumber", documentNumber: "1234567890123",
      accountType: "personal",
    });
    assert.equal(calls.length, 3);
    assert.equal(calls[1].url, "https://api.paystack.co/bank/validate");
    assert.deepEqual(JSON.parse(calls[1].body), {
      bank_code: "632005", country_code: "ZA", account_number: "0123456789",
      account_name: "Ann Bron", account_type: "personal",
      document_type: "identityNumber", document_number: "1234567890123",
    });
    assert.equal(JSON.parse(calls[2].body).name, "Ann Bron");
    assert.equal(JSON.parse(calls[2].body).account_number, "0123456789");
    assert.equal(result.id, "bank-account-1");
    assert.equal(saved.accountName, "Ann Bron");
    assert.equal(saved.accountLastFour, "6789");
    assert.notEqual(saved.encryptedRecipient, "RCP_test_123");
  });
});

test("South African bank account is not saved when Paystack verification flags fail", async (t) => {
  await withPaystackEnv(payoutEnv, async () => {
    let recipientCalls = 0;
    let saveCalls = 0;
    mockFetch(t, async (url) => {
      if (url.endsWith("/bank?currency=ZAR&enabled_for_verification=true")) {
        return jsonResponse([{ name: "Example South African Bank", code: "632005" }]);
      }
      if (url.endsWith("/bank/validate")) {
        return jsonResponse({
          verified: false, verificationMessage: "Account holder details do not match.",
          accountHolderMatch: false, accountAcceptsCredits: true, accountOpen: true,
        });
      }
      if (url.endsWith("/transferrecipient")) recipientCalls++;
      throw new Error("Unexpected Paystack endpoint: " + url);
    });
    const prisma = {
      providerBankAccount: {
        findFirst: async () => null,
        create: async () => { saveCalls++; },
      },
    };
    await assert.rejects(
      new ProviderPayoutService(prisma).addBankAccount("provider-1", {
        bankCode: "632005", bankName: "Example South African Bank", accountName: "Ann Bron",
        accountNumber: "0123456789", documentType: "identityNumber", documentNumber: "1234567890123",
        accountType: "personal",
      }),
      (error) => error.getStatus?.() === 400 && /Account holder details do not match/.test(error.message),
    );
    assert.equal(recipientCalls, 0);
    assert.equal(saveCalls, 0);
  });
});


test("provider withdrawal accepts a valid decimal amount and submits the exact ZAR cents", async (t) => {
  await withPaystackEnv(payoutEnv, async () => {
    const encryptionKey = createHash("sha256").update(payoutEnv.PAYSTACK_TOKEN_ENCRYPTION_KEY).digest();
    const iv = Buffer.alloc(12, 7);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update("RCP_test_withdrawal", "utf8"), cipher.final()]);
    const bank = {
      id: "bank-account-1", providerId: "provider-1", status: "ACTIVE", bankName: "Example Bank",
      accountLastFour: "6789", encryptedRecipient: encrypted.toString("base64"),
      recipientIv: iv.toString("hex"), recipientAuthTag: cipher.getAuthTag().toString("hex"),
    };
    const row = { id: "withdrawal-1", providerId: "provider-1", reference: "", amount: decimal(25), status: "PENDING" };
    let transferPayload;
    let reservation;
    mockFetch(t, async (url, options) => {
      assert.equal(url, "https://api.paystack.co/transfer");
      transferPayload = JSON.parse(options.body);
      return jsonResponse({ reference: transferPayload.reference, status: "pending", transfer_code: "TR_test_1" });
    });
    const prisma = {
      providerWalletWithdrawal: {
        findUnique: async () => null,
        updateMany: async ({ data }) => { Object.assign(row, data); return { count: 1 }; },
        findUniqueOrThrow: async () => row,
      },
      providerBankAccount: { findFirst: async () => bank },
      providerWallet: { findUnique: async () => ({ id: "wallet-1", availableBalance: decimal(100) }) },
      $transaction: async (callback) => callback({
        providerWallet: {
          updateMany: async (args) => { reservation = args; return { count: 1 }; },
          findUniqueOrThrow: async () => ({ availableBalance: decimal(75) }),
        },
        providerWalletWithdrawal: { create: async ({ data }) => { Object.assign(row, data); return row; } },
        providerWalletTransaction: { create: async () => {} },
      }),
    };
    const result = await new ProviderPayoutService(prisma).withdraw("provider-1", {
      bankAccountId: "bank-account-1", amount: "25.00", idempotencyKey: "wallet-withdraw-12345678",
    });
    assert.equal(transferPayload.amount, 2500);
    assert.equal(transferPayload.source, "balance");
    assert.equal(transferPayload.recipient, "RCP_test_withdrawal");
    assert.equal(result.amount, "25.00");
    assert.equal(result.status, "PROCESSING");
    assert.equal(reservation.data.availableBalance.decrement, 25);
    assert.equal(reservation.data.pendingBalance.increment, 25);
  });
});

test("provider withdrawal rejects malformed, negative, zero and over-precision amounts", async () => {
  await withPaystackEnv(payoutEnv, async () => {
    const service = new ProviderPayoutService({});
    for (const amount of ["", "0", "-1.00", "1.234", "1e2", "abc", "123456789.00"]) {
      await assert.rejects(
        service.withdraw("provider-1", { bankAccountId: "bank-1", amount, idempotencyKey: "wallet-withdraw-12345678" }),
        (error) => error.getStatus?.() === 400 && /valid withdrawal amount/.test(error.message),
        amount,
      );
    }
  });
});


test("staff dispute resolution in the Provider's favour starts payment against the Customer account", async () => {
  let chargeArgs;
  const controller = new MarketplaceController(
    { resolveJobDispute: async () => ({
      disputeId: "dispute-1", requestId: "request-1", paymentSeekerId: "customer-1",
      jobStatus: "COMPLETED", nextStep: "PAYMENT",
    }) },
    {},
    { chargeDefaultSavedCard: async (...args) => { chargeArgs = args; return { success: true, status: "COMPLETE" }; } },
    {},
  );
  const result = await controller.resolveJobDispute({ id: "staff-1" }, "dispute-1", { outcome: "PROVIDER" });
  assert.deepEqual(chargeArgs, ["customer-1", "request-1"]);
  assert.deepEqual(result.paymentInitiation, { success: true, status: "COMPLETE" });
  assert.equal("paymentSeekerId" in result, false);
});

test("staff dispute resolution still returns completed job when automatic Customer charge needs attention", async () => {
  const controller = new MarketplaceController(
    { resolveJobDispute: async () => ({
      disputeId: "dispute-1", requestId: "request-1", paymentSeekerId: "customer-1",
      jobStatus: "COMPLETED", nextStep: "PAYMENT",
    }) },
    {},
    { chargeDefaultSavedCard: async () => { throw new Error("No default card"); } },
    {},
  );
  const result = await controller.resolveJobDispute({ id: "staff-1" }, "dispute-1", { outcome: "PROVIDER" });
  assert.equal(result.jobStatus, "COMPLETED");
  assert.equal(result.paymentInitiation.status, "FAILED");
  assert.match(result.paymentInitiation.message, /No default card/);
});

test("replayed withdrawal request returns its original status without reserving or transferring twice", async (t) => {
  await withPaystackEnv(payoutEnv, async () => {
    let transactionCalls = 0;
    let bankLookupCalls = 0;
    let transferCalls = 0;
    const prisma = {
      providerWalletWithdrawal: {
        findUnique: async () => ({ id: "withdrawal-1", providerId: "provider-1", reference: "AS-WD-existing", amount: decimal(25), status: "PROCESSING" }),
      },
      providerBankAccount: { findFirst: async () => { bankLookupCalls++; return null; } },
      $transaction: async () => { transactionCalls++; },
    };
    mockFetch(t, async () => { transferCalls++; throw new Error("Should not transfer on idempotent replay"); });
    const result = await new ProviderPayoutService(prisma).withdraw("provider-1", {
      bankAccountId: "bank-account-1", amount: "25.00", idempotencyKey: "wallet-withdraw-replay-123",
    });
    assert.equal(result.status, "PROCESSING");
    assert.equal(transactionCalls, 0);
    assert.equal(bankLookupCalls, 0);
    assert.equal(transferCalls, 0);
  });
});

test("failed Paystack transfer returns reserved funds to available wallet exactly once", async (t) => {
  await withPaystackEnv(payoutEnv, async () => {
    const withdrawal = { id: "withdrawal-1", walletId: "wallet-1", reference: "AS-WD-failed", amount: decimal(25), status: "PROCESSING", transferCode: "TR_failed" };
    const wallet = { id: "wallet-1", availableBalance: 10, pendingBalance: 25 };
    const ledger = [];
    mockFetch(t, async (url) => {
      assert.equal(url, "https://api.paystack.co/transfer/verify/AS-WD-failed");
      return jsonResponse({ reference: withdrawal.reference, status: "failed", transfer_code: "TR_failed" });
    });
    const prisma = {
      providerWalletWithdrawal: { findUnique: async () => ({ ...withdrawal }) },
      $transaction: async (callback) => callback({
        providerWalletWithdrawal: { updateMany: async ({ where, data }) => {
          assert.equal(where.status, "PROCESSING");
          Object.assign(withdrawal, data);
          return { count: 1 };
        }},
        providerWallet: {
          findUniqueOrThrow: async () => wallet,
          update: async ({ data }) => {
            if (data.pendingBalance?.decrement) wallet.pendingBalance -= data.pendingBalance.decrement;
            if (data.availableBalance?.increment) wallet.availableBalance += data.availableBalance.increment;
            return wallet;
          },
        },
        providerWalletTransaction: { create: async ({ data }) => ledger.push(data) },
      }),
    };
    const service = new ProviderPayoutService(prisma);
    await service.handleTransferWebhook("transfer.failed", { reference: withdrawal.reference });
    assert.equal(withdrawal.status, "FAILED");
    assert.equal(wallet.pendingBalance, 0);
    assert.equal(wallet.availableBalance, 35);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].type, "WITHDRAWAL_RETURNED");
    await service.handleTransferWebhook("transfer.failed", { reference: withdrawal.reference });
    assert.equal(wallet.availableBalance, 35);
    assert.equal(ledger.length, 1);
  });
});

test("a Paystack reversal after a completed withdrawal restores the funds to available balance", async (t) => {
  await withPaystackEnv(payoutEnv, async () => {
    const withdrawal = { id: "withdrawal-1", walletId: "wallet-1", reference: "AS-WD-reversed", amount: decimal(40), status: "COMPLETED", transferCode: "TR_reversed" };
    const wallet = { id: "wallet-1", availableBalance: 5, pendingBalance: 0 };
    const ledger = [];
    mockFetch(t, async (url) => {
      assert.equal(url, "https://api.paystack.co/transfer/verify/AS-WD-reversed");
      return jsonResponse({ reference: withdrawal.reference, status: "reversed", transfer_code: "TR_reversed" });
    });
    const prisma = {
      providerWalletWithdrawal: { findUnique: async () => ({ ...withdrawal }) },
      $transaction: async (callback) => callback({
        providerWalletWithdrawal: { updateMany: async ({ where, data }) => {
          assert.equal(where.status, "COMPLETED");
          Object.assign(withdrawal, data);
          return { count: 1 };
        }},
        providerWallet: {
          findUniqueOrThrow: async () => wallet,
          update: async ({ data }) => {
            if (data.pendingBalance?.decrement) wallet.pendingBalance -= data.pendingBalance.decrement;
            if (data.availableBalance?.increment) wallet.availableBalance += data.availableBalance.increment;
            return wallet;
          },
        },
        providerWalletTransaction: { create: async ({ data }) => ledger.push(data) },
      }),
    };
    const service = new ProviderPayoutService(prisma);
    await service.handleTransferWebhook("transfer.reversed", { reference: withdrawal.reference });
    assert.equal(withdrawal.status, "REVERSED");
    assert.equal(wallet.availableBalance, 45);
    assert.equal(wallet.pendingBalance, 0);
    assert.equal(ledger.length, 1);
    assert.equal(Number(ledger[0].amount), 40);
    assert.equal(ledger[0].type, "WITHDRAWAL_RETURNED");
    await service.handleTransferWebhook("transfer.reversed", { reference: withdrawal.reference });
    assert.equal(wallet.availableBalance, 45);
    assert.equal(ledger.length, 1);
  });
});


test("definitive Paystack transfer rejection releases the reserved wallet funds", async (t) => {
  await withPaystackEnv(payoutEnv, async () => {
    const encryptionKey = createHash("sha256").update(payoutEnv.PAYSTACK_TOKEN_ENCRYPTION_KEY).digest();
    const iv = Buffer.alloc(12, 8);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update("RCP_rejected", "utf8"), cipher.final()]);
    const bank = {
      id: "bank-account-1", providerId: "provider-1", status: "ACTIVE", bankName: "Example Bank",
      accountLastFour: "6789", encryptedRecipient: encrypted.toString("base64"),
      recipientIv: iv.toString("hex"), recipientAuthTag: cipher.getAuthTag().toString("hex"),
    };
    const wallet = { id: "wallet-1", availableBalance: 100, pendingBalance: 0 };
    const withdrawal = { id: "withdrawal-1", providerId: "provider-1", walletId: "wallet-1", reference: "", amount: decimal(25), status: "PENDING" };
    const ledger = [];
    mockFetch(t, async () => ({
      ok: false, status: 400,
      json: async () => ({ status: false, message: "Insufficient Paystack transfer balance." }),
    }));
    const prisma = {
      providerWalletWithdrawal: {
        findUnique: async ({ where }) => where.idempotencyKey ? null : withdrawal,
        findUniqueOrThrow: async () => withdrawal,
      },
      providerBankAccount: { findFirst: async () => bank },
      providerWallet: { findUnique: async () => wallet },
      $transaction: async (callback) => callback({
        providerWallet: {
          updateMany: async ({ data }) => {
            wallet.availableBalance -= data.availableBalance.decrement;
            wallet.pendingBalance += data.pendingBalance.increment;
            return { count: 1 };
          },
          findUniqueOrThrow: async () => wallet,
          update: async ({ data }) => {
            wallet.pendingBalance -= data.pendingBalance.decrement;
            wallet.availableBalance += data.availableBalance.increment;
            return wallet;
          },
        },
        providerWalletWithdrawal: {
          create: async ({ data }) => { Object.assign(withdrawal, data); return withdrawal; },
          updateMany: async ({ data }) => { Object.assign(withdrawal, data); return { count: 1 }; },
        },
        providerWalletTransaction: { create: async ({ data }) => ledger.push(data) },
      }),
    };
    const result = await new ProviderPayoutService(prisma).withdraw("provider-1", {
      bankAccountId: "bank-account-1", amount: "25.00", idempotencyKey: "wallet-withdraw-rejected-123",
    });
    assert.equal(result.status, "FAILED");
    assert.equal(wallet.availableBalance, 100);
    assert.equal(wallet.pendingBalance, 0);
    assert.equal(ledger.length, 2);
    assert.equal(ledger[1].type, "WITHDRAWAL_RETURNED");
  });
});

test("withdrawal validates Paystack configuration before reserving wallet funds", async () => {
  await withPaystackEnv({ ...payoutEnv, PAYSTACK_MODE: "live" }, async () => {
    let reservationCalls = 0;
    const prisma = {
      providerWalletWithdrawal: { findUnique: async () => null },
      providerBankAccount: { findFirst: async () => ({ id: "bank-1", encryptedRecipient: "", recipientIv: "", recipientAuthTag: "" }) },
      providerWallet: { findUnique: async () => ({ id: "wallet-1", availableBalance: decimal(100) }) },
      $transaction: async () => { reservationCalls++; },
    };
    await assert.rejects(
      new ProviderPayoutService(prisma).withdraw("provider-1", {
        bankAccountId: "bank-1", amount: "10.00", idempotencyKey: "wallet-withdraw-config-123",
      }),
      (error) => error.getStatus?.() === 503,
    );
    assert.equal(reservationCalls, 0);
  });
});

test("pending withdrawal reconciliation verifies old transfers and applies terminal Paystack status", async () => {
  const rows = [
    { id: "withdrawal-old", reference: "AS-WD-old", status: "PENDING" },
    { id: "withdrawal-processing", reference: "AS-WD-processing", status: "PROCESSING" },
  ];
  const rescheduled = [];
  const applied = [];
  const prisma = {
    providerWalletWithdrawal: {
      findMany: async (args) => {
        assert.equal(args.take, 25);
        assert.deepEqual(args.where.status.in, ["PENDING", "PROCESSING"]);
        return rows;
      },
      updateMany: async (args) => { rescheduled.push(args); return { count: 1 }; },
    },
  };
  const service = new ProviderPayoutService(prisma);
  service.request = async (path) => ({
    reference: decodeURIComponent(path.split("/").at(-1)),
    status: "success",
    transfer_code: "TR_verified",
  });
  service.applyVerifiedTransfer = async (...args) => { applied.push(args); };
  await service.reconcilePendingWithdrawals();
  assert.equal(applied.length, 2);
  assert.equal(applied[0][0], "AS-WD-old");
  assert.equal(applied[0][2], "success");
  assert.equal(rescheduled.length, 2);
});

test("ambiguous or not-found Paystack withdrawal verification never resubmits or releases reserved funds", async () => {
  const row = { id: "withdrawal-ambiguous", reference: "AS-WD-ambiguous", status: "PROCESSING" };
  const rescheduled = [];
  let transferSubmissionCalls = 0;
  const prisma = {
    providerWalletWithdrawal: {
      findMany: async () => [row],
      updateMany: async (args) => { rescheduled.push(args); return { count: 1 }; },
    },
  };
  const service = new ProviderPayoutService(prisma);
  service.request = async () => { throw new Error("Paystack transfer not found"); };
  service.applyVerifiedTransfer = async () => { throw new Error("Must not reconcile an unknown transfer"); };
  // The recovery path performs verification only; it must never call /transfer.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/transfer")) transferSubmissionCalls++;
    throw new Error("Unexpected network call");
  };
  try {
    await service.reconcilePendingWithdrawals();
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(transferSubmissionCalls, 0);
  assert.equal(rescheduled.length, 1);
  assert.deepEqual(rescheduled[0].where, { id: row.id, status: row.status });
});
