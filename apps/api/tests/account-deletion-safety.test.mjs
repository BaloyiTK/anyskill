import test from "node:test";
import assert from "node:assert/strict";
import { AuthService } from "../dist/auth/auth.service.js";

const blockerCases = [
  ["an open Seeker request", "serviceRequest"],
  ["an active or disputed job", "jobEngagement"],
  ["a completed unpaid service", "jobEngagement"],
  ["an unsettled Provider payout", "jobEngagement"],
  ["an outstanding Provider offer", "providerResponse"],
  ["an incoming Provider match", "requestMatch"],
  ["an active saved payment card", "savedPaymentMethod"],
  ["a pending PayFast card registration", "payFastCardSetup"],
  ["a pending Paystack card verification or refund", "paystackCardSetup"],
];

for (const [description, delegateName] of blockerCases) {
  test(`account deletion is blocked by ${description}`, async () => {
    let mediaDeleted = false;
    let transactionStarted = false;
    const delegates = {
      serviceRequest: { findFirst: async () => delegateName === "serviceRequest" ? { id: "request-1" } : null },
      jobEngagement: { findFirst: async () => delegateName === "jobEngagement" ? { id: "job-1" } : null },
      providerResponse: { findFirst: async () => delegateName === "providerResponse" ? { id: "offer-1" } : null },
      requestMatch: { findFirst: async () => delegateName === "requestMatch" ? { id: "match-1" } : null },
      savedPaymentMethod: { findFirst: async () => delegateName === "savedPaymentMethod" ? { id: "card-1" } : null },
      payFastCardSetup: { findFirst: async () => delegateName === "payFastCardSetup" ? { id: "setup-1" } : null },
      paystackCardSetup: { findFirst: async () => delegateName === "paystackCardSetup" ? { id: "setup-2" } : null },
    };
    const prisma = {
      user: { findUnique: async () => ({ id: "user-1", email: "user@example.invalid", deletedAt: null }) },
      ...delegates,
      $transaction: async () => { transactionStarted = true; throw new Error("deletion transaction must not start"); },
    };
    const service = new AuthService(prisma, {}, {}, {
      deleteUserAssets: async () => { mediaDeleted = true; },
    });
    await assert.rejects(service.deleteAccount("user-1"), /Before deleting your account/);
    assert.equal(mediaDeleted, false, "private evidence must not be deleted when account deletion is blocked");
    assert.equal(transactionStarted, false, "account rows must remain intact when deletion is blocked");
  });
}


test("account deletion removes support messages and customer tickets before deleting the user", async () => {
  const calls = [];
  const tx = new Proxy({}, {
    get(_target, delegate) {
      return new Proxy({}, {
        get(_delegate, method) {
          return async (args) => {
            calls.push({ delegate: String(delegate), method: String(method), args });
            return method === "delete" ? { id: "user-1" } : { count: 0 };
          };
        },
      });
    },
  });
  const prisma = new Proxy({
    user: { findUnique: async () => ({ id: "user-1", email: "user@example.invalid", deletedAt: null }) },
    $transaction: async (callback) => callback(tx),
  }, {
    get(target, property) {
      if (property in target) return target[property];
      return { findFirst: async () => null };
    },
  });
  const service = new AuthService(prisma, {}, {}, {
    deleteUserAssets: async () => {},
  });

  const result = await service.deleteAccount("user-1");
  const authoredMessages = calls.findIndex((x) => x.delegate === "supportTicketMessage" && x.method === "deleteMany");
  const customerTickets = calls.findIndex((x) => x.delegate === "supportTicket" && x.method === "deleteMany");
  const userDelete = calls.findIndex((x) => x.delegate === "user" && x.method === "delete");

  assert.ok(authoredMessages >= 0, "messages authored by the account must be removed");
  assert.ok(customerTickets > authoredMessages, "customer-owned tickets must be removed after authored messages");
  assert.ok(userDelete > customerTickets, "support references must be cleared before deleting the user");
  assert.deepEqual(calls[authoredMessages].args.where, { senderId: "user-1" });
  assert.deepEqual(calls[customerTickets].args.where, { customerId: "user-1" });
  assert.equal(result.deleted, true);
});
