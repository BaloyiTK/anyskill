import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { PaystackService } from "../dist/marketplace/paystack.service.js";

const ENV_KEYS = ["PAYSTACK_MODE", "PAYSTACK_SECRET_KEY", "PAYSTACK_PUBLIC_API_URL", "PAYSTACK_TOKEN_ENCRYPTION_KEY"];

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
  await withPaystackEnv(baseEnv, async () => {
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
    assert.equal(saved.status, "ACTIVE");
  });
});
