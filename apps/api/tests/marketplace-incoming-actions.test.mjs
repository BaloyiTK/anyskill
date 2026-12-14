import test from "node:test";
import assert from "node:assert/strict";
import { MarketplaceService } from "../dist/marketplace/marketplace.service.js";
import { PayFastService } from "../dist/marketplace/payfast.service.js";
import { Prisma } from "@prisma/client";

function serviceWith(transaction) {
  // New Provider exclusivity checks query these delegates in the same
  // transaction. Default them to "no existing commitment" unless a test
  // explicitly supplies a matching row.
  const tx = { ...transaction };
  tx.jobEngagement = { findFirst: async () => null, ...transaction.jobEngagement };
  tx.providerResponse = { findFirst: async () => null, ...transaction.providerResponse };
  tx.requestMatch = { findFirst: async () => null, updateMany: async () => ({ count: 0 }), ...transaction.requestMatch };

  const prisma = {
    $transaction: async (callback) => callback(tx),
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerProfile: { hourlyRate: 250, assessmentFee: 0 } }) },
  };
  return new MarketplaceService(prisma, {});
}

test("decline immediately advances matching after recording the Provider response", async () => {
  const calls = [];
  const tx = {
    serviceRequest: {
      findFirst: async () => ({ matchingWave: 2 }),
      updateMany: async (args) => { calls.push(["request-next", args]); return { count: 1 }; },
    },
    requestMatch: { updateMany: async (args) => { calls.push(["match", args]); return { count: 1 }; } },
    providerResponse: { create: async (args) => { calls.push(["response", args]); return { id: "response-1" }; } },
  };
  const service = serviceWith(tx);
  service.dispatchNextWave = async (...args) => { calls.push(["dispatch", args]); return { notified: 1, wave: 3 }; };
  const result = await service.declineIncomingRequest("provider-1", "request-1");

  assert.deepEqual(result, { success: true, requestId: "request-1", status: "DECLINED", matching: { notified: 1, wave: 3 } });
  assert.deepEqual(calls.find(([name]) => name === "match")[1], {
    where: { requestId: "request-1", providerId: "provider-1", status: "NOTIFIED", request: { status: "OPEN" } },
    data: { status: "EXPIRED" },
  });
  assert.deepEqual(calls.find(([name]) => name === "response")[1], {
    data: { requestId: "request-1", providerId: "provider-1", status: "DECLINED" },
  });
  assert.ok(calls.findIndex(([name]) => name === "response") < calls.findIndex(([name]) => name === "dispatch"));
  assert.deepEqual(calls.find(([name]) => name === "dispatch")[1], ["request-1", 3]);
});

test("decline rejects a request that is no longer awaiting this provider", async () => {
  let responseCreated = false;
  const tx = {
    serviceRequest: { findFirst: async () => ({ matchingWave: 1 }) },
    requestMatch: { updateMany: async () => ({ count: 0 }) },
    providerResponse: { create: async () => { responseCreated = true; } },
  };
  await assert.rejects(
    serviceWith(tx).declineIncomingRequest("different-provider", "request-1"),
    (error) => error.getStatus?.() === 409,
  );
  assert.equal(responseCreated, false);
});

test("accept cannot create an offer after the provider match has expired or been declined", async () => {
  let responseCreated = false;
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: { findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", status: "OPEN" }) },
    requestMatch: { findUnique: async () => ({ id: "match-1", status: "EXPIRED" }) },
    providerResponse: { create: async () => { responseCreated = true; } },
  };
  await assert.rejects(
    serviceWith(tx).respondToRequest("provider-1", "request-1"),
    (error) => error.getStatus?.() === 409,
  );
  assert.equal(responseCreated, false);
});


test("declining a Seeker offer atomically withdraws the exact offer and notifies its Provider", async () => {
  const calls = [];
  const tx = {
    serviceRequest: {
      findFirst: async (args) => { calls.push(["request", args]); return { id: "request-1", matchingWave: 2 }; },
      updateMany: async (args) => { calls.push(["request-update", args]); return { count: 1 }; },
    },
    providerResponse: {
      updateMany: async (args) => { calls.push(["offer-update", args]); return { count: 1 }; },
      findFirst: async () => ({ providerId: "provider-1" }),
    },
    requestMatch: {
      updateMany: async (args) => { calls.push(["match-expire", args]); return { count: 1 }; },
    },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const service = serviceWith(tx);
  service.dispatchNextWave = async (...args) => { calls.push(["dispatch", args]); return { notified: 1, wave: 3 }; };

  const result = await service.declineProviderOffer("seeker-1", "request-1", "response-1");

  assert.deepEqual(result, {
    success: true, requestId: "request-1", responseId: "response-1",
    status: "WITHDRAWN", matching: { notified: 1, wave: 3 },
  });
  assert.deepEqual(calls.find(([name]) => name === "offer-update")[1], {
    where: {
      id: "response-1",
      requestId: "request-1",
      status: "OFFERED",
      request: { is: { id: "request-1", seekerId: "seeker-1", status: "OPEN" } },
    },
    data: { status: "WITHDRAWN" },
  });
  assert.deepEqual(calls.find(([name]) => name === "match-expire")[1], {
    where: { requestId: "request-1", providerId: "provider-1", status: { in: ["NOTIFIED", "RESPONDED"] } },
    data: { status: "EXPIRED" },
  });
  assert.equal(calls.find(([name]) => name === "notification")[1].data.userId, "provider-1");
  assert.ok(calls.findIndex(([name]) => name === "notification") < calls.findIndex(([name]) => name === "dispatch"));
});

test("declining an offer fails closed when selection or cancellation already changed it", async () => {
  let notificationCreated = false;
  let dispatched = false;
  const tx = {
    serviceRequest: { findFirst: async () => ({ id: "request-1", matchingWave: 1 }) },
    providerResponse: {
      updateMany: async () => ({ count: 0 }),
      findFirst: async () => ({ providerId: "provider-1" }),
    },
    appNotification: { create: async () => { notificationCreated = true; } },
  };
  const service = serviceWith(tx);
  service.dispatchNextWave = async () => { dispatched = true; return { notified: 0, wave: 2 }; };

  await assert.rejects(
    service.declineProviderOffer("seeker-1", "request-1", "response-1"),
    (error) => error.getStatus?.() === 409,
  );
  assert.equal(notificationCreated, false);
  assert.equal(dispatched, false);
});

test("an expired Provider response is released, notified, and matching advances", async () => {
  const calls = [];
  const now = new Date();
  const prisma = {
    serviceRequest: {
      findMany: async () => [{ id: "request-1", matchingWave: 2 }],
      updateMany: async (args) => { calls.push(["claim", args]); return { count: 1 }; },
      update: async (args) => { calls.push(["request-update", args]); },
    },
    providerResponse: { count: async () => 0 },
    requestMatch: {
      findMany: async (args) => {
        calls.push(["expired-matches", args]);
        return [{ providerId: "provider-1" }];
      },
      updateMany: async (args) => { calls.push(["expire-matches", args]); return { count: 1 }; },
    },
    appNotification: {
      createMany: async (args) => { calls.push(["notify", args]); },
    },
  };
  const service = new MarketplaceService(prisma, {});
  service.dispatchNextWave = async (...args) => { calls.push(["dispatch", args]); return { notified: 1, wave: 3 }; };

  await service.expandExpiredWaves();

  const expiredQuery = calls.find(([name]) => name === "expired-matches")[1];
  assert.equal(expiredQuery.where.status, "NOTIFIED");
  assert.ok(expiredQuery.where.notifiedAt.lte instanceof Date);
  assert.deepEqual(calls.find(([name]) => name === "expire-matches")[1].data, { status: "EXPIRED" });
  assert.equal(calls.find(([name]) => name === "notify")[1].data[0].userId, "provider-1");
  assert.equal(calls.find(([name]) => name === "notify")[1].data[0].data.type, "MATCHED_REQUEST_EXPIRED");
  assert.deepEqual(calls.find(([name]) => name === "dispatch")[1], ["request-1", 3]);
  assert.ok(calls.findIndex(([name]) => name === "notify") < calls.findIndex(([name]) => name === "dispatch"));
});

test("initial matching failure leaves the newly created request queued for worker recovery", async () => {
  let createArgs;
  const service = new MarketplaceService({
    user: { findUnique: async () => ({ identityVerification: "VERIFIED" }) },
    $transaction: async (callback) => callback({
      $queryRaw: async () => [],
      user: { findUnique: async () => ({ identityVerification: "VERIFIED" }) },
      serviceRequest: {
        findFirst: async () => null,
        create: async (args) => {
          createArgs = args;
          return {
          id: "request-queued",
          title: args.data.title,
          skillCategory: args.data.skillCategory,
          description: args.data.description,
          imageUrls: args.data.imageUrls,
          location: args.data.location,
          deliveryMode: args.data.deliveryMode,
          matchingStartedAt: new Date(),
          preferredStartAt: args.data.preferredStartAt,
          instructions: args.data.instructions,
          status: "OPEN",
          createdAt: new Date(),
          };
        },
      },
    }),
  }, {});
  service.dispatchNextWave = async () => { throw new Error("temporary matching outage"); };

  const result = await service.createRequest("seeker-1", {
    title: "Repair a leaking tap",
    skillCategory: "plumber",
    description: "Kitchen tap is leaking",
    deliveryMode: "REMOTE",
  });

  assert.ok(createArgs.data.matchingNextAt instanceof Date);
  assert.deepEqual(result.matching, { notified: 0, wave: 0, queued: true });
});


test("request creation rechecks Seeker identity after locking the user row", async () => {
  const calls = [];
  const service = new MarketplaceService({
    user: { findUnique: async () => ({ identityVerification: "VERIFIED" }) },
    $transaction: async (callback) => callback({
      $queryRaw: async () => { calls.push("lock-user"); return []; },
      user: { findUnique: async () => { calls.push("read-locked-user"); return { identityVerification: "REJECTED" }; } },
      serviceRequest: {
        findFirst: async () => { throw new Error("must not query active requests after identity rejection"); },
        create: async () => { throw new Error("must not create request after identity rejection"); },
      },
    }),
  }, {});
  await assert.rejects(
    service.createRequest("seeker-1", {
      title: "Repair a leaking tap",
      skillCategory: "plumber",
      deliveryMode: "REMOTE",
    }),
    (error) => error.getResponse?.()?.code === "IDENTITY_VERIFICATION_REQUIRED",
  );
  assert.deepEqual(calls, ["lock-user", "read-locked-user"]);
});

test("cancelling an open request silently expires matches and offers without notifying unselected Providers", async () => {
  const calls = [];
  const tx = {
    serviceRequest: {
      findFirst: async () => ({ id: "request-1", title: "Fix a tap", status: "OPEN" }),
      updateMany: async (args) => { calls.push(["request-update", args]); return { count: 1 }; },
    },
    requestMatch: {
      updateMany: async (args) => { calls.push(["matches-expired", args]); return { count: 2 }; },
    },
    providerResponse: {
      updateMany: async (args) => { calls.push(["offers-withdrawn", args]); return { count: 2 }; },
    },
    appNotification: {
      create: async (args) => { calls.push(["notification", args]); },
      createMany: async (args) => { calls.push(["notifications", args]); },
    },
  };
  const result = await serviceWith(tx).cancelRequest("seeker-1", "request-1");
  assert.deepEqual(result, { success: true, requestId: "request-1", status: "CANCELLED" });
  assert.ok(calls.some(([name]) => name === "matches-expired"));
  assert.ok(calls.some(([name]) => name === "offers-withdrawn"));
  assert.equal(calls.some(([name]) => name === "notification" || name === "notifications"), false);
});

test("cancelling an in-progress service stops the work timer and preserves elapsed time", async () => {
  const calls = [];
  const startedAt = new Date(Date.now() - 30_000);
  const segmentStartedAt = new Date(Date.now() - 5_000);
  const job = {
    id: "job-1", providerId: "provider-1", status: "IN_PROGRESS",
    workStartedAt: startedAt, workAccumulatedMs: 12_000,
    workSegmentStartedAt: segmentStartedAt, workPausedAt: null, workEndedAt: null,
  };
  const tx = {
    serviceRequest: {
      findFirst: async () => ({ id: "request-1", title: "Repair a tap", status: "CLOSED" }),
      updateMany: async (args) => { calls.push(["request", args]); return { count: 1 }; },
    },
    jobEngagement: {
      findUnique: async () => job,
      updateMany: async (args) => { calls.push(["job", args]); return { count: 1 }; },
    },
    jobCompletionSubmission: { updateMany: async (args) => { calls.push(["completion", args]); return { count: 0 }; } },
    jobDispute: { updateMany: async (args) => { calls.push(["dispute", args]); return { count: 0 }; } },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const result = await serviceWith(tx).cancelRequest("seeker-1", "request-1");
  assert.equal(result.status, "CANCELLED");
  const update = calls.find(([name]) => name === "job")[1];
  assert.equal(update.data.status, "CANCELLED");
  assert.equal(update.data.workSegmentStartedAt, null);
  assert.equal(update.data.workPausedAt, null);
  assert.ok(update.data.workAccumulatedMs >= 17_000);
  assert.ok(update.data.workEndedAt instanceof Date);
});

test("Provider cancellation closes an active dispute and rejects pending completion evidence", async () => {
  const calls = [];
  const job = {
    id: "job-1", providerId: "provider-1", seekerId: "seeker-1", status: "DISPUTED",
    workStartedAt: new Date(Date.now() - 60_000), workAccumulatedMs: 45_000,
    workSegmentStartedAt: null, workPausedAt: new Date(), workEndedAt: null,
    request: { title: "Repair a tap", status: "CLOSED" },
  };
  const tx = {
    jobEngagement: {
      findUnique: async () => job,
      updateMany: async (args) => { calls.push(["job", args]); return { count: 1 }; },
    },
    serviceRequest: { updateMany: async (args) => { calls.push(["request", args]); return { count: 1 }; } },
    jobCompletionSubmission: { updateMany: async (args) => { calls.push(["completion", args]); return { count: 1 }; } },
    jobDispute: { updateMany: async (args) => { calls.push(["dispute", args]); return { count: 1 }; } },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const result = await serviceWith(tx).cancelSelectedJob("provider-1", "request-1");
  assert.equal(result.status, "CANCELLED");
  const completion = calls.find(([name]) => name === "completion")[1];
  assert.equal(completion.data.status, "REJECTED");
  const dispute = calls.find(([name]) => name === "dispute")[1];
  assert.deepEqual(dispute.where.status, { in: ["OPEN", "UNDER_REVIEW"] });
  assert.equal(dispute.data.status, "RESOLVED_CANCELLED");
  assert.ok(dispute.data.resolvedAt instanceof Date);
});

test("matching skips busy Providers and requires an approved matching skill", async () => {
  const calls = [];
  const request = {
    id: "request-1", seekerId: "seeker-1", skillCategory: "plumber",
    location: null, latitude: null, longitude: null, searchRadiusKm: 10,
    deliveryMode: "REMOTE", status: "OPEN", matchingStartedAt: new Date(),
    matchingWave: 1,
  };
  const tx = {
    $queryRaw: async (query) => { calls.push(["lock", String(query)]); return []; },
    serviceRequest: {
      findUnique: async () => request,
      update: async (args) => { calls.push(["request-update", args]); },
    },
    requestMatch: {
      findMany: async () => [],
      findFirst: async ({ where }) => where.providerId === "busy-provider" ? { id: "active-match" } : null,
      create: async (args) => { calls.push(["match-create", args]); },
    },
    providerSkill: {
      findMany: async ({ where }) => where.userId === "pending-skill-provider"
        ? [{ category: "plumber" }]
        : [{ category: "plumber" }],
    },
    providerResponse: {
      findFirst: async (args) => { calls.push(["offer-check", args]); return null; },
    },
    jobEngagement: { findFirst: async () => null },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const prisma = {
    serviceRequest: { findUnique: async () => request },
    $transaction: async (callback) => callback(tx),
  };
  const service = new MarketplaceService(prisma, {});
  service.rankedProviders = async () => [
    { userId: "busy-provider", score: 9000 },
    { userId: "pending-skill-provider", score: 8000 },
    { userId: "eligible-provider", score: 7000 },
  ];
  tx.providerSkill.findMany = async ({ where }) => where.userId === "pending-skill-provider"
    ? []
    : [{ category: "plumber" }];

  const result = await service.dispatchNextWave("request-1", 2);

  assert.equal(result.notified, 1);
  assert.equal(result.wave, 2);
  assert.equal(calls.filter(([name]) => name === "lock").length, 4);
  assert.equal(calls.find(([name]) => name === "match-create")[1].data.providerId, "eligible-provider");
  assert.equal(calls.find(([name]) => name === "notification")[1].data.userId, "eligible-provider");
  const eligibleOfferCheck = calls.find(([name, args]) =>
    name === "offer-check" && args.where.providerId === "eligible-provider"
  );
  assert.deepEqual(eligibleOfferCheck[1], {
    where: {
      providerId: "eligible-provider",
      status: "OFFERED",
      request: { status: "OPEN" },
    },
    select: { id: true },
  });
});

test("accept revalidates active Provider status and approved skill before creating an offer", async () => {
  for (const provider of [
    { identityVerification: "VERIFIED", providerRoleStatus: "PENDING", providerProfile: { hourlyRate: 250, assessmentFee: 0 } },
    { identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE", providerProfile: { hourlyRate: 250, assessmentFee: 0 } },
  ]) {
    let responseCreated = false;
    let skillLookup;
    const tx = {
      $queryRaw: async () => [],
      serviceRequest: {
        findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", skillCategory: "Plumber", status: "OPEN" }),
        updateMany: async () => ({ count: 1 }),
      },
      requestMatch: {
        findUnique: async () => ({ id: "match-1", status: "NOTIFIED", notifiedAt: new Date() }),
        updateMany: async () => ({ count: 1 }),
      },
      user: { findUnique: async () => provider },
      providerSkill: {
        findFirst: async (args) => { skillLookup = args; return provider.providerRoleStatus === "ACTIVE" ? null : { id: "skill-1" }; },
      },
      providerResponse: { create: async () => { responseCreated = true; } },
      appNotification: { create: async () => {} },
    };
    await assert.rejects(
      serviceWith(tx).respondToRequest("provider-1", "request-1"),
      (error) => error.getStatus?.() === 403,
    );
    assert.equal(responseCreated, false);
    if (provider.providerRoleStatus === "ACTIVE") {
      assert.deepEqual(skillLookup.where, {
        userId: "provider-1", category: "plumber", status: "APPROVED", isPaused: false,
      });
    }
  }
});

test("Provider acceptance claims the live match before creating and notifying the Seeker offer", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => { calls.push("request-lock"); return []; },
    serviceRequest: {
      findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", skillCategory: "Plumber", status: "OPEN" }),
      updateMany: async (args) => { calls.push(["request-update", args]); return { count: 1 }; },
    },
    requestMatch: {
      findUnique: async () => ({ id: "match-1", status: "NOTIFIED", notifiedAt: new Date() }),
      updateMany: async (args) => { calls.push(["match-claim", args]); return { count: 1 }; },
    },
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE", providerProfile: { hourlyRate: 250, assessmentFee: 30, assessmentRequired: true } }) },
    providerSkill: { findFirst: async () => ({ id: "skill-1", hourlyRate: 350, assessmentFee: 30, assessmentRequired: true }) },
    providerResponse: { create: async (args) => { calls.push(["offer", args]); return { id: "offer-1", status: "OFFERED" }; } },
    appNotification: { create: async (args) => { calls.push(["seeker-notification", args]); } },
  };
  const result = await serviceWith(tx).respondToRequest("provider-1", "request-1");
  assert.deepEqual(result, { id: "offer-1", status: "OFFERED" });
  assert.equal(calls[0], "request-lock");
  assert.deepEqual(calls.find((item) => Array.isArray(item) && item[0] === "match-claim")[1], {
    where: { id: "match-1", requestId: "request-1", providerId: "provider-1", status: "NOTIFIED" },
    data: { status: "RESPONDED" },
  });
  assert.equal(calls.findIndex((item) => Array.isArray(item) && item[0] === "match-claim")
    < calls.findIndex((item) => Array.isArray(item) && item[0] === "offer"), true);
  const offerData = calls.find((item) => Array.isArray(item) && item[0] === "offer")[1].data;
  assert.equal(offerData.hourlyRateAtOffer, 350, "The offer must use the requested skill rate, not the legacy Provider-wide rate.");
  assert.equal(offerData.assessmentFeeAtOffer, 0);
  assert.equal(offerData.assessmentRequiredAtOffer, true);
  assert.equal(offerData.message, null);
  assert.equal(calls.find((item) => Array.isArray(item) && item[0] === "seeker-notification")[1].data.data.responseId, "offer-1");
});

test("Provider acceptance respects the assessment setting saved for that skill", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: {
      findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", skillCategory: "Plumber", status: "OPEN" }),
      updateMany: async () => ({ count: 1 }),
    },
    requestMatch: {
      findUnique: async () => ({ id: "match-1", status: "NOTIFIED", notifiedAt: new Date() }),
      updateMany: async () => ({ count: 1 }),
    },
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE", providerProfile: { assessmentFee: 0, assessmentRequired: false } }) },
    providerSkill: { findFirst: async () => ({ id: "skill-1", hourlyRate: 425, assessmentFee: 0, assessmentRequired: false }) },
    providerResponse: { create: async (args) => { calls.push(args); return { id: "offer-1", status: "OFFERED" }; } },
    appNotification: { create: async () => {} },
  };
  const result = await serviceWith(tx).respondToRequest("provider-1", "request-1");
  assert.deepEqual(result, { id: "offer-1", status: "OFFERED" });
  assert.deepEqual(calls[0].data, {
    requestId: "request-1",
    providerId: "provider-1",
    message: null,
    status: "OFFERED",
    hourlyRateAtOffer: 425,
    perKilometreRateAtOffer: null,
    assessmentFeeAtOffer: 0,
    assessmentRequiredAtOffer: false,
  });
});


test("Provider can require a free assessment when accepting a request", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: {
      findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", skillCategory: "Plumber", status: "OPEN" }),
      updateMany: async () => ({ count: 1 }),
    },
    requestMatch: {
      findUnique: async () => ({ id: "match-1", status: "NOTIFIED", notifiedAt: new Date() }),
      updateMany: async () => ({ count: 1 }),
    },
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE", providerProfile: { assessmentFee: 0, assessmentRequired: true } }) },
    providerSkill: { findFirst: async () => ({ id: "skill-1", hourlyRate: 425, assessmentFee: 0, assessmentRequired: true }) },
    providerResponse: { create: async (args) => { calls.push(args); return { id: "offer-1", status: "OFFERED" }; } },
    appNotification: { create: async () => {} },
  };
  await serviceWith(tx).respondToRequest("provider-1", "request-1");
  assert.equal(calls[0].data.assessmentRequiredAtOffer, true);
  assert.equal(calls[0].data.assessmentFeeAtOffer, 0);
});

test("Driving offers bypass the assessment stage even when legacy skill data says otherwise", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: {
      findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", skillCategory: "Driving", status: "OPEN" }),
      updateMany: async () => ({ count: 1 }),
    },
    requestMatch: {
      findUnique: async () => ({ id: "match-1", status: "NOTIFIED", notifiedAt: new Date() }),
      updateMany: async () => ({ count: 1 }),
    },
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE" }) },
    providerSkill: { findFirst: async () => ({ id: "skill-1", hourlyRate: 425, perKilometreRate: 12.5, assessmentRequired: true, details: { drivingServiceType: "OTHER" } }) },
    providerResponse: { create: async (args) => { calls.push(args); return { id: "offer-1", status: "OFFERED" }; } },
    appNotification: { create: async () => {} },
  };
  await serviceWith(tx).respondToRequest("provider-1", "request-1");
  assert.equal(calls[0].data.hourlyRateAtOffer, null);
  assert.equal(calls[0].data.perKilometreRateAtOffer, 12.5);
  assert.equal(calls[0].data.assessmentRequiredAtOffer, false);
  assert.equal(calls[0].data.assessmentFeeAtOffer, 0);
});

test("Provider acceptance fails closed when the match compare-and-set loses a race", async () => {
  let offerCreated = false;
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: { findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", skillCategory: "Plumber", status: "OPEN" }) },
    requestMatch: {
      findUnique: async () => ({ id: "match-1", status: "NOTIFIED", notifiedAt: new Date() }),
      updateMany: async () => ({ count: 0 }),
    },
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE", providerProfile: { hourlyRate: 250 } }) },
    providerSkill: { findFirst: async () => ({ id: "skill-1", hourlyRate: 250 }) },
    providerResponse: { create: async () => { offerCreated = true; } },
  };
  await assert.rejects(
    serviceWith(tx).respondToRequest("provider-1", "request-1"),
    (error) => error.getStatus?.() === 409,
  );
  assert.equal(offerCreated, false);
});

test("Seeker selection rejects a Provider whose identity, account, or requested skill is no longer approved", async () => {
  for (const scenario of [
    { seeker: "VERIFIED", provider: { identityVerification: "PENDING", providerRoleStatus: "ACTIVE" } },
    { seeker: "VERIFIED", provider: { identityVerification: "VERIFIED", providerRoleStatus: "SUSPENDED" } },
    { seeker: "REJECTED", provider: { identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE" } },
  ]) {
    let requestClosed = false;
    const tx = {
      $queryRaw: async () => [],
      serviceRequest: { findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", status: "OPEN", title: "Fix a tap", skillCategory: "Plumber" }), updateMany: async () => { requestClosed = true; return { count: 1 }; } },
      providerResponse: { findFirst: async () => ({ id: "offer-1", providerId: "provider-1", hourlyRateAtOffer: 250, assessmentFeeAtOffer: 0 }) },
      user: { findUnique: async ({ where }) => where.id === "seeker-1" ? { identityVerification: scenario.seeker } : scenario.provider },
      providerSkill: { findFirst: async () => ({ id: "skill-1" }) },
    };
    await assert.rejects(
      serviceWith(tx).selectProvider("seeker-1", "request-1", "offer-1"),
      (error) => error.getStatus?.() === 403,
    );
    assert.equal(requestClosed, false);
  }
  let requestClosed = false;
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: { findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", status: "OPEN", title: "Fix a tap", skillCategory: "Plumber" }), updateMany: async () => { requestClosed = true; return { count: 1 }; } },
    providerResponse: { findFirst: async () => ({ id: "offer-1", providerId: "provider-1", hourlyRateAtOffer: 250, assessmentFeeAtOffer: 0 }) },
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE" }) },
    providerSkill: { findFirst: async () => null },
  };
  await assert.rejects(
    serviceWith(tx).selectProvider("seeker-1", "request-1", "offer-1"),
    (error) => error.getStatus?.() === 403,
  );
  assert.equal(requestClosed, false);
});

test("Seeker selection creates one engagement and notifies only after the exact offer is selected", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => { calls.push("request-lock"); return []; },
    serviceRequest: {
      findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", status: "OPEN", title: "Fix a tap", skillCategory: "Plumber" }),
      updateMany: async () => { calls.push("request-close"); return { count: 1 }; },
    },
    providerResponse: {
      findFirst: async () => ({ id: "offer-1", providerId: "provider-1", hourlyRateAtOffer: 250, assessmentFeeAtOffer: 30 }),
      updateMany: async (args) => { calls.push(["offer-update", args]); return { count: 1 }; },
    },
    user: { findUnique: async ({ where }) => where.id === "seeker-1" ? { identityVerification: "VERIFIED" } : { identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE" } },
    providerSkill: { findFirst: async () => ({ id: "skill-1" }) },
    requestMatch: { updateMany: async () => { calls.push("match-update"); return { count: 1 }; } },
    jobEngagement: { create: async (args) => { calls.push(["job", args]); } },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const result = await serviceWith(tx).selectProvider("seeker-1", "request-1", "offer-1");
  assert.deepEqual(result, {
    success: true, requestId: "request-1", selectedResponseId: "offer-1",
    selectedProviderId: "provider-1", status: "ASSESSMENT_PENDING",
  });
  assert.deepEqual(calls.find((item) => Array.isArray(item) && item[0] === "offer-update")[1], {
    where: { id: "offer-1", requestId: "request-1", providerId: "provider-1", status: "OFFERED" },
    data: { status: "SELECTED" },
  });
  const jobIndex = calls.findIndex((item) => Array.isArray(item) && item[0] === "job");
  const notificationIndices = calls.map((item, index) => Array.isArray(item) && item[0] === "notification" ? index : -1).filter((index) => index >= 0);
  assert.equal(jobIndex > calls.indexOf("request-close"), true);
  assert.equal(notificationIndices.length, 2);
  assert.ok(notificationIndices.every((index) => index > jobIndex));
  assert.equal(calls.find((item) => Array.isArray(item) && item[0] === "job")[1].data.hourlyRate, 250);
});

test("Selecting a Driving offer carries the no-assessment rule into the job", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: {
      findUnique: async () => ({ id: "request-1", seekerId: "seeker-1", status: "OPEN", title: "Driving service", skillCategory: "Driving", tripDistanceKm: 12.5 }),
      updateMany: async () => ({ count: 1 }),
    },
    providerResponse: {
      findFirst: async () => ({ id: "offer-1", providerId: "provider-1", hourlyRateAtOffer: null, perKilometreRateAtOffer: 10, assessmentFeeAtOffer: 0, assessmentRequiredAtOffer: false }),
      updateMany: async () => ({ count: 1 }),
    },
    user: { findUnique: async () => ({ identityVerification: "VERIFIED", providerRoleStatus: "ACTIVE" }) },
    providerSkill: { findFirst: async () => ({ id: "skill-1", details: { drivingServiceType: "OTHER" } }) },
    requestMatch: { updateMany: async () => ({ count: 1 }) },
    jobEngagement: { create: async (args) => { calls.push(["job", args]); } },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const result = await serviceWith(tx).selectProvider("seeker-1", "request-1", "offer-1");
  const job = calls.find(([name]) => name === "job")[1].data;
  assert.equal(result.status, "ESTIMATE_APPROVED");
  assert.equal(job.status, "ESTIMATE_APPROVED");
  assert.equal(job.assessmentRequired, false);
  assert.equal(Number(job.hourlyRate), 0);
  assert.equal(Number(job.perKilometreRate), 10);
  assert.equal(Number(job.tripDistanceKm), 12.5);
  assert.equal(Number(job.estimatedTotal), 125);
  assert.ok(calls.some(([name, args]) => name === "notification" && args.data.data.type === "PROVIDER_SELECTED"));
  assert.equal(calls.some(([name, args]) => name === "notification" && String(args.data.title).toLowerCase().includes("assessment")), false);
});

test("no-assessment hourly jobs reject all additional-hours requests", async () => {
  const job = { id: "job-1", providerId: "provider-1", status: "IN_PROGRESS", assessmentRequired: false, workSegmentStartedAt: new Date(), workPausedAt: null, workAccumulatedMs: 0 };
  const tx = {
    $queryRaw: async () => [],
    jobEngagement: { findUnique: async () => job },
    jobCostAdjustment: { count: async () => 0, create: async () => { throw new Error("An adjustment must not be created"); } },
  };
  await assert.rejects(
    serviceWith(tx).requestAdditionalHours("provider-1", "request-1", { additionalHours: 1, reason: "The work is taking longer than expected" }),
    (error) => error.getStatus?.() === 409 && /capped at one billable hour/i.test(error.message),
  );
});

test("notification recovery uses the start time of the active delivery attempt", async () => {
  const calls = [];
  const prisma = {
    appNotification: {
      updateMany: async (args) => { calls.push(["notification", args]); return { count: 0 }; },
    },
    notificationDeviceDelivery: {
      updateMany: async (args) => { calls.push(["device", args]); return { count: 0 }; },
    },
    welcomeEmailOutbox: {
      updateMany: async (args) => { calls.push(["welcome", args]); return { count: 0 }; },
      findMany: async () => [],
    },
  };
  const service = new MarketplaceService(prisma, {});
  service.expandExpiredWaves = async () => {};
  service.retryExhaustedRequests = async () => {};
  service.dispatchPendingNotifications = async () => {};
  service.pollExpoPushReceipts = async () => {};

  await service.runWorkerCycle();

  const recovery = calls.find(([name]) => name === "notification")[1];
  assert.deepEqual(recovery.where, {
    deliveryStatus: "SENDING",
    deliveryStartedAt: { lt: recovery.where.deliveryStartedAt.lt },
  });
  assert.ok(recovery.where.deliveryStartedAt.lt instanceof Date);
  assert.deepEqual(recovery.data, { deliveryStatus: "PENDING", deliveryStartedAt: null });
});

test("welcome email worker retries a persisted outbox item after SMTP failure", async () => {
  const updates = [];
  const prisma = {
    welcomeEmailOutbox: {
      findMany: async () => [{
        id: "welcome-1", recipientEmail: "member@example.com",
        displayName: "Sam Example", providerReviewPending: true, attempts: 1,
      }],
      updateMany: async (args) => { updates.push(args); return { count: 1 }; },
    },
  };
  const mail = {
    sendWelcomeEmail: async () => { throw Object.assign(new Error("SMTP unavailable"), { code: "ECONNECTION" }); },
  };
  const service = new MarketplaceService(prisma, {}, mail);

  await service.dispatchPendingWelcomeEmails();

  assert.deepEqual(updates[0].where, { id: "welcome-1", status: "PENDING", attempts: 1 });
  assert.deepEqual(updates[0].data, { status: "SENDING", attempts: { increment: 1 } });
  assert.equal(updates[1].where.status, "SENDING");
  assert.equal(updates[1].data.status, "PENDING");
  assert.ok(updates[1].data.nextAttemptAt instanceof Date);
  assert.equal(updates[1].data.lastError, "ECONNECTION");
});

test("matching does not dispatch the same request wave twice", async () => {
  let transactionStarted = false;
  const request = {
    id: "request-1", seekerId: "seeker-1", skillCategory: "plumber",
    location: null, latitude: null, longitude: null, searchRadiusKm: 10,
    deliveryMode: "REMOTE", status: "OPEN", matchingStartedAt: new Date(),
    matchingWave: 3,
  };
  const prisma = {
    serviceRequest: { findUnique: async () => request },
    $transaction: async (callback) => {
      transactionStarted = true;
      return callback({
        $queryRaw: async () => [],
        serviceRequest: { findUnique: async () => request },
      });
    },
  };
  const service = new MarketplaceService(prisma, {});
  service.rankedProviders = async () => { throw new Error("ranking should not run after a wave was already committed"); };

  const result = await service.dispatchNextWave("request-1", 3);

  assert.equal(transactionStarted, false);
  assert.deepEqual(result, { notified: 0, wave: 3, alreadyDispatched: true });
});


test("estimate submission uses a conditional state transition and rejects a stale concurrent submit", async () => {
  const calls = [];
  const tx = {
    jobEngagement: {
      findUnique: async () => ({ id: "job-1", requestId: "request-1", providerId: "provider-1", seekerId: "seeker-1", status: "ASSESSMENT_PENDING", hourlyRate: 250, assessmentCompletedAt: new Date() }),
      updateMany: async (args) => { calls.push(args); return { count: 0 }; },
    },
    appNotification: { create: async () => { throw new Error("must not notify after a failed claim"); } },
  };
  await assert.rejects(
    serviceWith(tx).submitEstimate("provider-1", "request-1", { estimatedHours: 2, notes: "Two hours to complete the repair." }),
    (error) => error.getStatus?.() === 409,
  );
  assert.deepEqual(calls[0].where, { id: "job-1", providerId: "provider-1", status: "ASSESSMENT_PENDING" });
});

test("estimate decision is single-winner and cannot be reversed by a stale second decision", async () => {
  const calls = [];
  let notifications = 0;
  const tx = {
    jobEngagement: {
      findUnique: async () => ({ id: "job-1", requestId: "request-1", providerId: "provider-1", seekerId: "seeker-1", status: "ESTIMATE_SUBMITTED" }),
      updateMany: async (args) => { calls.push(args); return { count: 0 }; },
    },
    appNotification: { create: async () => { notifications += 1; } },
  };
  await assert.rejects(
    serviceWith(tx).decideEstimate("seeker-1", "request-1", { approved: false, note: "Please clarify the materials and labour." }),
    (error) => error.getStatus?.() === 409,
  );
  assert.deepEqual(calls[0].where, { id: "job-1", seekerId: "seeker-1", status: "ESTIMATE_SUBMITTED" });
  assert.equal(notifications, 0);
});


test("additional-hours decision cannot overwrite a decision committed by another client", async () => {
  const calls = [];
  let notifications = 0;
  const tx = {
    jobEngagement: { findUnique: async () => ({ id: "job-1", providerId: "provider-1", seekerId: "seeker-1", status: "IN_PROGRESS", workPausedAt: new Date(), workSegmentStartedAt: null }) },
    jobCostAdjustment: {
      findFirst: async () => ({ id: "adjustment-1", engagementId: "job-1", status: "PENDING" }),
      updateMany: async (args) => { calls.push(args); return { count: 0 }; },
    },
    appNotification: { create: async () => { notifications += 1; } },
  };
  await assert.rejects(
    serviceWith(tx).decideAdditionalHours("seeker-1", "request-1", "adjustment-1", { approved: true }),
    (error) => error.getStatus?.() === 409,
  );
  assert.deepEqual(calls[0].where, { id: "adjustment-1", engagementId: "job-1", status: "PENDING" });
  assert.equal(notifications, 0);
});

test("completion review cannot overwrite a completion decision already committed elsewhere", async () => {
  const calls = [];
  let jobChanged = false;
  let notifications = 0;
  const tx = {
    jobEngagement: {
      findUnique: async () => ({ id: "job-1", providerId: "provider-1", seekerId: "seeker-1", status: "COMPLETION_PENDING" }),
      updateMany: async () => { jobChanged = true; return { count: 1 }; },
    },
    jobCompletionSubmission: {
      findFirst: async () => ({ id: "submission-1", engagementId: "job-1", status: "PENDING" }),
      updateMany: async (args) => { calls.push(args); return { count: 0 }; },
    },
    appNotification: { create: async () => { notifications += 1; } },
  };
  await assert.rejects(
    serviceWith(tx).decideJobCompletion("seeker-1", "request-1", "submission-1", { approved: true }),
    (error) => error.getStatus?.() === 409,
  );
  assert.deepEqual(calls[0].where, { id: "submission-1", engagementId: "job-1", status: "PENDING" });
  assert.equal(jobChanged, false);
  assert.equal(notifications, 0);
});


test("additional-hours request atomically stops billable time while awaiting Seeker approval", async () => {
  const startedAt = new Date(Date.now() - 5_000);
  const calls = [];
  const job = { id: "job-1", requestId: "request-1", providerId: "provider-1", seekerId: "seeker-1", status: "IN_PROGRESS", workAccumulatedMs: 2_000, workSegmentStartedAt: startedAt, workPausedAt: null, hourlyRate: 250 };
  const tx = {
    $queryRaw: async () => [],
    jobEngagement: { findUnique: async () => job, updateMany: async (args) => { calls.push(args); return { count: 1 }; } },
    jobCostAdjustment: { count: async () => 0, create: async ({data}) => ({id:"adjustment-1",status:"PENDING",...data}) },
    appNotification: { create: async () => {} },
  };
  const result = await serviceWith(tx).requestAdditionalHours("provider-1", "request-1", {additionalHours:1,reason:"Unexpected extra work discovered"});
  assert.equal(calls[0].data.workSegmentStartedAt, null);
  assert.ok(calls[0].data.workPausedAt instanceof Date);
  assert.ok(calls[0].data.workAccumulatedMs >= 7_000);
  assert.equal(result.status, "PENDING");
});

test("additional-hours decision does not restart the timer automatically", async () => {
  const calls = [];
  const job = {id:"job-1",providerId:"provider-1",seekerId:"seeker-1",status:"IN_PROGRESS",workPausedAt:new Date(),workSegmentStartedAt:null};
  const adjustment = {id:"adjustment-1",engagementId:"job-1",status:"PENDING"};
  const tx = {
    jobEngagement: {findUnique:async()=>job},
    jobCostAdjustment: {findFirst:async()=>adjustment,updateMany:async(args)=>{calls.push(args);return {count:1};},findUniqueOrThrow:async()=>({...adjustment,status:"APPROVED"})},
    appNotification:{create:async()=>{}},
  };
  const result = await serviceWith(tx).decideAdditionalHours("seeker-1","request-1","adjustment-1",{approved:true});
  assert.equal(result.resumeRequired,true);
  assert.equal(result.workPaused,true);
  assert.equal(calls.length,1);
});

test("completion rejection leaves the timer paused until the Provider explicitly resumes", async () => {
  const job = {id:"job-1",seekerId:"seeker-1",providerId:"provider-1",status:"COMPLETION_PENDING"};
  const submission = {id:"submission-1",status:"PENDING"};
  const calls = [];
  const tx = {
    jobEngagement:{findUnique:async()=>job,updateMany:async(args)=>{calls.push(args);return {count:1};}},
    jobCompletionSubmission:{findFirst:async()=>submission,updateMany:async()=>({count:1}),findUniqueOrThrow:async()=>({...submission,status:"REJECTED"})},
    jobCostAdjustment:{aggregate:async()=>({_sum:{requestedAmount:null}})},
    appNotification:{create:async()=>{}},
  };
  const result = await serviceWith(tx).decideJobCompletion("seeker-1","request-1","submission-1",{approved:false,note:"The repair is incomplete and still leaking."});
  assert.equal(result.jobStatus,"IN_PROGRESS");
  assert.equal(calls[0].data.workSegmentStartedAt,null);
  assert.ok(calls[0].data.workPausedAt instanceof Date);
});



test("Seeker final approval snapshots labour and approved extras without an assessment fee", async () => {
  const calls = [];
  const job = {id:"job-1",seekerId:"seeker-1",providerId:"provider-1",status:"COMPLETION_PENDING",estimatedTotal:"500.00",assessmentFee:"75.00"};
  const submission = {id:"submission-1",status:"PENDING"};
  const tx = {
    jobEngagement:{findUnique:async()=>job,updateMany:async(args)=>{calls.push(args);return {count:1};}},
    jobCompletionSubmission:{findFirst:async()=>submission,updateMany:async()=>({count:1}),findUniqueOrThrow:async()=>({...submission,status:"APPROVED"})},
    jobCostAdjustment:{aggregate:async()=>({_sum:{requestedAmount:"125.00"}})},
    jobFinancialTransaction:{createMany:async({data})=>{calls.push({ledger:data});}},
    serviceRequest:{updateMany:async()=>({count:1})},
    appNotification:{createMany:async({data})=>{calls.push({notifications:data});}},
  };
  const result = await serviceWith(tx).decideJobCompletion("seeker-1","request-1","submission-1",{approved:true});
  assert.equal(result.jobStatus,"COMPLETED");
  assert.equal(result.finalAmountDue,"625.00");
  assert.equal(result.nextStep,"RATINGS");
  assert.equal(result.paymentStatus,"UNPAID");
  assert.equal(result.successfulDebit,false);
  assert.equal(result.providerPayoutStatus,"NOT_SENT");
  assert.equal(result.providerPayoutAmount,"562.50");
  assert.equal(result.platformCommissionAmount,"62.50");
  assert.equal(calls[0].where.finalAmountDue,null);
  assert.equal(calls[0].data.finalAmountDue.toFixed(2),"625.00");
  assert.equal(calls[0].data.finalApprovedAt instanceof Date,true);
  assert.deepEqual(calls.find((call)=>call.ledger)?.ledger.map((entry)=>entry.transactionType),["SEEKER_PAYMENT","PROVIDER_PAYOUT","PLATFORM_COMMISSION"]);
  assert.deepEqual(calls.find((call)=>call.ledger)?.ledger.map((entry)=>entry.amount.toFixed(2)),["625.00","562.50","62.50"]);
  assert.deepEqual(calls.find((call)=>call.ledger)?.ledger.map((entry)=>entry.status),["PENDING","PENDING","PENDING"]);
});

test("opening a dispute pauses the job and notifies the other party", async () => {
  const calls = [];
  const job = {id:"job-1",seekerId:"seeker-1",providerId:"provider-1",status:"COMPLETION_PENDING",requestId:"request-1"};
  const tx = {
    $queryRaw:async()=>[],
    jobEngagement:{findUnique:async()=>job,updateMany:async(args)=>{calls.push(["job",args]);return {count:1};}},
    jobCompletionSubmission:{findFirst:async()=>({id:"submission-1"})},
    jobDispute:{findFirst:async()=>null,create:async({data})=>({id:"dispute-1",...data})},
    appNotification:{create:async(args)=>calls.push(["notification",args])},
  };
  const result = await serviceWith(tx).openJobDispute("seeker-1","request-1",{reason:"The completed work does not match the approved estimate or agreed scope."});
  assert.equal(result.id,"dispute-1");
  assert.equal(calls[0][1].data.status,"DISPUTED");
  assert.equal(calls[0][1].data.workSegmentStartedAt,null);
  assert.equal(calls[1][1].data.userId,"provider-1");
});

test("staff dispute resolution records the decision and keeps the timer paused for corrective work", async () => {
  const calls = [];
  const dispute = {id:"dispute-1",engagementId:"job-1",status:"OPEN",engagement:{id:"job-1",requestId:"request-1",seekerId:"seeker-1",providerId:"provider-1"}};
  const tx = {
    $queryRaw:async()=>[],
    jobDispute:{findUnique:async()=>dispute,updateMany:async(args)=>{calls.push(["dispute",args]);return {count:1};}},
    jobCompletionSubmission:{findFirst:async()=>({id:"submission-1"}),updateMany:async(args)=>calls.push(["submission",args])},
    jobEngagement:{updateMany:async(args)=>{calls.push(["job",args]);return {count:1};}},
    serviceRequest:{updateMany:async(args)=>calls.push(["request",args])},
    appNotification:{createMany:async(args)=>calls.push(["notifications",args])},
    staffAuditLog:{create:async(args)=>calls.push(["audit",args])},
  };
  const result = await serviceWith(tx).resolveJobDispute("staff-1","dispute-1",{outcome:"SEEKER",note:"Provider must return and correct the incomplete repair before closure."});
  assert.equal(result.jobStatus,"IN_PROGRESS");
  assert.equal(calls.find(([name])=>name==="job")[1].data.workSegmentStartedAt,null);
  assert.ok(calls.find(([name])=>name==="job")[1].data.workPausedAt instanceof Date);
  assert.equal(calls.some(([name])=>name==="request"),false);
  assert.equal(calls.find(([name])=>name==="audit")[1].data.action,"JOB_DISPUTE_RESOLVED");
});

test("matching uses approved ProviderSkill records even when the profile skill cache is stale", async () => {
  const prisma = {
    providerProfile: {
      findMany: async () => [{
        userId: "provider-1",
        // Simulate a legacy/stale denormalized profile that omitted Plumbing.
        skillCategories: [],
        deliveryModes: ["REMOTE"],
        maxTravelDistanceKm: 25,
        liveLatitude: null,
        liveLongitude: null,
        liveAccuracyM: null,
        liveLocationUpdatedAt: null,
        user: {
          onboardingDraft: null,
          providerSkills: [{ category: "plumber" }],
        },
      }],
    },
    jobEngagement: { groupBy: async () => [] },
    providerReview: { groupBy: async () => [] },
  };
  const service = new MarketplaceService(prisma, {});
  const ranked = await service.rankedProviders({
    id: "request-1",
    seekerId: "seeker-1",
    skillCategory: "plumber",
    location: null,
    latitude: null,
    longitude: null,
    searchRadiusKm: 10,
    deliveryMode: "REMOTE",
  });

  assert.deepEqual(ranked, [{ userId: "provider-1", score: 10000 }]);
});


test("matching ranks exact-skill Providers by completed jobs, experience, then distance", async () => {
  const provider = (userId, years, latitude) => ({
    userId,
    deliveryModes: ["ONSITE"],
    maxTravelDistanceKm: 25,
    liveLatitude: latitude,
    liveLongitude: 28,
    liveAccuracyM: 10,
    liveLocationUpdatedAt: new Date(),
    user: { providerSkills: [{ category: "Plumber", details: { yearsOfExperience: years } }] },
  });
  const prisma = {
    $queryRaw: async () => [
      { user_id: "provider-a" }, { user_id: "provider-b" },
      { user_id: "provider-c" }, { user_id: "provider-d" },
      { user_id: "wrong-skill" },
    ],
    providerProfile: { findMany: async () => [
      provider("provider-a", "1 year", -26.21),
      provider("provider-b", "10 years", -26.205),
      provider("provider-c", "10 years", -26.21),
      provider("provider-d", "9 years", -26.202),
      { ...provider("wrong-skill", "50 years", -26.2), user: { providerSkills: [{ category: "Electrician", details: { yearsOfExperience: 50 } }] } },
    ] },
    jobEngagement: { groupBy: async () => [
      { providerId: "provider-a", _count: { _all: 3 } },
      { providerId: "provider-b", _count: { _all: 2 } },
      { providerId: "provider-c", _count: { _all: 2 } },
      { providerId: "provider-d", _count: { _all: 2 } },
      { providerId: "wrong-skill", _count: { _all: 99 } },
    ] },
  };
  const ranked = await new MarketplaceService(prisma, {}).rankedProviders({
    id: "request-1", seekerId: "seeker-1", skillCategory: "plumber",
    location: null, latitude: -26.2, longitude: 28, searchRadiusKm: 10, deliveryMode: "ONSITE",
  });
  assert.deepEqual(ranked.map((item) => item.userId), ["provider-a", "provider-b", "provider-c", "provider-d"]);
  assert.deepEqual(ranked.map((item) => item.score), [10000, 9999, 9998, 9997]);
});

test("Provider going online immediately retries recent open requests for an approved skill", async () => {
  const calls = [];
  const transaction = {
    $queryRaw: async () => [],
    user: {
      findUnique: async () => ({
        providerRoleStatus: "ACTIVE",
        identityVerification: "VERIFIED",
      }),
    },
    providerProfile: {
      upsert: async () => ({ isAvailable: true }),
    },
  };
  const prisma = {
    $transaction: async (callback) => callback(transaction),
    user: transaction.user,
    providerProfile: transaction.providerProfile,
    providerSkill: {
      findMany: async (args) => {
        calls.push(["approved-skills", args]);
        return [{ category: "Plumber", hourlyRate: 250 }];
      },
    },
    serviceRequest: {
      findMany: async (args) => {
        calls.push(["open-requests", args]);
        return [{ id: "request-1", matchingWave: 0 }];
      },
    },
  };
  const service = new MarketplaceService(prisma, { notifyChanged() {} });
  service.dispatchNextWave = async (...args) => {
    calls.push(["dispatch", args]);
    return { notified: 1, wave: 1 };
  };

  await service.updateProviderProfile("provider-1", {
    publicName: "Available Plumber",
    hourlyRate: 250,
    assessmentFee: 0,
    skillCategories: ["Plumber"],
    serviceAreas: ["Johannesburg"],
    deliveryModes: ["REMOTE"],
    isAvailable: true,
    latitude: -26.2,
    longitude: 28.0,
    accuracyM: 10,
  });

  const skillQuery = calls.find(([name]) => name === "approved-skills")[1];
  assert.deepEqual(skillQuery.where, { userId: "provider-1", status: "APPROVED", isPaused: false });
  const requestQuery = calls.find(([name]) => name === "open-requests")[1];
  assert.equal(requestQuery.where.status, "OPEN");
  assert.deepEqual(requestQuery.where.skillCategory, { in: ["Plumber"], mode: "insensitive" });
  assert.equal(requestQuery.where.matchingStartedAt, undefined, "older open requests must remain eligible for later Providers");
  assert.deepEqual(requestQuery.where.OR, [
    { matchingExhaustedAt: { not: null } },
    { matchingNextAt: { lte: requestQuery.where.OR[1].matchingNextAt.lte } },
    {
      matchingNextAt: null,
      providerResponses: { none: { status: "OFFERED" } },
      matches: { none: { status: { in: ["NOTIFIED", "RESPONDED"] } } },
    },
  ]);
  assert.deepEqual(calls.find(([name]) => name === "dispatch")[1], ["request-1", 1]);
});


test("Provider offer review lists only the current Provider open offers", async () => {
  const expected = [{ id: "offer-1", requestId: "request-1", status: "OFFERED" }];
  const prisma = { providerResponse: { findMany: async (args) => {
    assert.deepEqual(args.where, { providerId: "provider-1", status: "OFFERED", request: { status: "OPEN" } });
    assert.deepEqual(args.orderBy, { createdAt: "desc" });
    return expected;
  } } };
  const service = new MarketplaceService(prisma, {});
  assert.deepEqual(await service.listMyOffers("provider-1"), expected);
});


test("remote Provider readiness does not require a physical en-route event", async () => {
  const calls = [];
  const tx = {
    jobEngagement: {
      findUnique: async () => ({
        id: "job-remote", providerId: "provider-1", seekerId: "seeker-1", status: "ASSESSMENT_PENDING",
        providerEnRouteAt: null, providerArrivedAt: null,
        request: { title: "Remote consultation", deliveryMode: "REMOTE" },
      }),
      updateMany: async (args) => { calls.push(["engagement", args]); return { count: 1 }; },
    },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const result = await serviceWith(tx).markProviderArrived("provider-1", "request-remote");
  assert.equal(result.success, true);
  assert.ok(result.providerArrivedAt instanceof Date);
  assert.equal(calls[0][1].where.providerEnRouteAt, undefined);
  assert.equal(calls[1][1].data.data.type, "PROVIDER_REMOTE_READY_CONFIRMATION_REQUIRED");
});

test("on-site Provider cannot report arrival before starting the journey", async () => {
  const tx = {
    jobEngagement: {
      findUnique: async () => ({
        id: "job-onsite", providerId: "provider-1", seekerId: "seeker-1", status: "ASSESSMENT_PENDING",
        providerEnRouteAt: null, providerArrivedAt: null,
        request: { title: "On-site repair", deliveryMode: "ONSITE" },
      }),
    },
  };
  await assert.rejects(
    serviceWith(tx).markProviderArrived("provider-1", "request-onsite"),
    (error) => error.getStatus?.() === 409 && /starting your journey/i.test(error.message),
  );
});

test("confirmed no-assessment service can start work", async () => {
  const calls = [];
  const job = {
    id: "job-1", providerId: "provider-1", seekerId: "seeker-1",
    status: "ASSESSMENT_PENDING", assessmentRequired: false,
    providerArrivedAt: new Date(), seekerArrivalConfirmedAt: new Date(),
  };
  const tx = {
    jobEngagement: {
      findUnique: async () => job,
      updateMany: async (args) => { calls.push(["update", args]); return { count: 1 }; },
      findUniqueOrThrow: async () => ({ ...job, status: "IN_PROGRESS" }),
    },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const result = await serviceWith(tx).startWork("provider-1", "request-1");
  assert.equal(result.status, "IN_PROGRESS");
  assert.equal(calls[0][1].where.assessmentRequired, false);
  assert.ok(calls[0][1].where.providerArrivedAt);
  assert.ok(calls[0][1].where.seekerArrivalConfirmedAt);
  assert.equal(calls[0][1].data.status, "IN_PROGRESS");
});

test("no-assessment work cannot start until the Seeker confirms Provider arrival or readiness", async () => {
  const job = {
    id: "job-1", providerId: "provider-1", seekerId: "seeker-1",
    status: "ASSESSMENT_PENDING", assessmentRequired: false,
    providerArrivedAt: new Date(), seekerArrivalConfirmedAt: null,
  };
  const tx = { jobEngagement: { findUnique: async () => job } };
  await assert.rejects(
    serviceWith(tx).startWork("provider-1", "request-1"),
    (error) => error.getStatus?.() === 409 && /Provider must confirm/i.test(error.message),
  );
});

test("remote Seeker confirmation records the second half of the remote-ready gate", async () => {
  const calls = [];
  const tx = {
    jobEngagement: {
      findUnique: async () => ({
        id: "job-remote", seekerId: "seeker-1", providerId: "provider-1", status: "ASSESSMENT_PENDING",
        providerArrivedAt: new Date(), seekerArrivalConfirmedAt: null,
        request: { title: "Remote consultation", deliveryMode: "REMOTE" },
      }),
      updateMany: async (args) => { calls.push(["engagement", args]); return { count: 1 }; },
    },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const result = await serviceWith(tx).confirmProviderArrival("seeker-1", "request-remote");
  assert.equal(result.success, true);
  assert.ok(result.seekerArrivalConfirmedAt instanceof Date);
  assert.equal(calls[1][1].data.data.type, "PROVIDER_REMOTE_READY_CONFIRMED");
});

test("public live discovery uses PostGIS radius filtering before loading provider profiles", async () => {
  let spatialQuery;
  let profileQuery;
  const service = new MarketplaceService({
    $queryRaw: async (query) => { spatialQuery = query; return [{ id: "nearby-profile" }]; },
    providerProfile: {
      findMany: async (args) => { profileQuery = args; return []; },
    },
  }, {});
  const result = await service.discoverNearbyProviders(-26.2, 28.0, 10);
  assert.deepEqual(result, []);
  assert.match(spatialQuery.sql, /ST_DWithin/);
  assert.ok(spatialQuery.values.includes(-26.2));
  assert.ok(spatialQuery.values.includes(28));
  assert.ok(spatialQuery.values.includes(10_000));
  assert.deepEqual(profileQuery.where.id, { in: ["nearby-profile"] });
  assert.equal(profileQuery.where.skillCategories, undefined);
  assert.deepEqual(profileQuery.where.user, { is: { providerRoleStatus: "ACTIVE", identityVerification: "VERIFIED" } });
  assert.deepEqual(profileQuery.select.user.select.providerSkills.where, { status: "APPROVED", isPaused: false });
});

test("live location updates are rejected after the Seeker confirms arrival", async () => {
  let locationUpdated = false;
  const service = new MarketplaceService({
    providerProfile: {
      findUnique: async () => ({ userId: "provider-1", isAvailable: true }),
      updateMany: async () => { locationUpdated = true; return { count: 1 }; },
    },
    jobEngagement: {
      findFirst: async (args) => {
        assert.equal(args.where.providerId, "provider-1");
        assert.deepEqual(args.where.seekerArrivalConfirmedAt, { not: null });
        return { id: "job-1" };
      },
    },
  }, {});
  await assert.rejects(
    service.updateProviderLiveLocation("provider-1", { latitude: -26.2, longitude: 28.0, accuracyM: 10 }),
    (error) => error.getStatus?.() === 409 && /stops after the Seeker confirms/i.test(error.message),
  );
  assert.equal(locationUpdated, false);
});


test("daily Provider earnings round each 90% job share before summing", async () => {
  let query;
  const service = new MarketplaceService({
    jobEngagement: {
      findMany: async (args) => {
        query = args;
        return [
          { finalAmountDue: new Prisma.Decimal("10.05") },
          { finalAmountDue: new Prisma.Decimal("10.05") },
        ];
      },
    },
  }, {});
  const result = await service.getProviderDailyEarnings("provider-1");
  assert.equal(result.amount, 18.10);
  assert.equal(result.completedJobs, 2);
  assert.equal(result.currency, "ZAR");
  assert.equal(query.where.providerId, "provider-1");
  assert.equal(query.where.status, "COMPLETED");
  assert.ok(query.where.finalApprovedAt.gte instanceof Date);
  assert.ok(query.where.finalApprovedAt.lt instanceof Date);
});

test("PayFast ITN claims a checkout once and duplicate callbacks do not write a second ledger", async () => {
  const calls = [];
  const checkout = {
    id: "checkout-1", userId: "seeker-1", engagementId: "job-1",
    merchantPaymentId: "AS-test", amount: new Prisma.Decimal("100.00"),
    status: "PENDING", saveCard: false, createdAt: new Date(),
    engagement: { providerId: "provider-1", requestId: "request-1" },
  };
  const prisma = {
    payFastCardSetup: { findUnique: async () => null },
    payFastCheckout: { findUnique: async () => checkout },
    $transaction: async (callback) => callback({
      payFastCheckout: { updateMany: async (args) => { calls.push(["claim", args]); return { count: 0 }; } },
      jobEngagement: { findUnique: async () => { throw new Error("duplicate ITN must not read or mutate job"); } },
      jobFinancialTransaction: { upsert: async () => { throw new Error("duplicate ITN must not write ledger"); } },
    }),
  };
  const service = new PayFastService(prisma);
  service.config = () => ({ merchantId: "12345678", passphrase: "test", sandboxHost: "https://sandbox.payfast.co.za" });
  service.isAllowedPayFastIp = () => true;
  service.formSignature = () => "valid";
  service.safeEqual = () => true;
  service.validateItnWithPayFast = async () => true;
  const result = await service.handleItn({
    signature: "valid", merchant_id: "12345678", m_payment_id: "AS-test",
    amount_gross: "100.00", payment_status: "COMPLETE", pf_payment_id: "pf-1",
  }, "197.97.145.144");
  assert.deepEqual(result, { success: true, duplicate: true });
  assert.deepEqual(calls[0][1].where, { id: "checkout-1", status: "PENDING" });
});

test("PayFast ITN commits payment ledger only after atomically claiming checkout and job", async () => {
  const calls = [];
  const amount = new Prisma.Decimal("100.00");
  const checkout = {
    id: "checkout-1", userId: "seeker-1", engagementId: "job-1",
    merchantPaymentId: "AS-test", amount, status: "PENDING", saveCard: false, createdAt: new Date(),
    engagement: { providerId: "provider-1", requestId: "request-1" },
  };
  const currentJob = {
    id: "job-1", seekerId: "seeker-1", providerId: "provider-1", status: "COMPLETED",
    paymentStatus: "PAYFAST_PENDING", finalAmountDue: amount,
  };
  const tx = {
    payFastCheckout: { updateMany: async (args) => { calls.push(["claim", args]); return { count: 1 }; } },
    jobEngagement: {
      findUnique: async () => currentJob,
      updateMany: async (args) => { calls.push(["job-paid", args]); return { count: 1 }; },
    },
    jobFinancialTransaction: { upsert: async (args) => { calls.push(["ledger", args]); } },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const prisma = {
    payFastCardSetup: { findUnique: async () => null },
    payFastCheckout: { findUnique: async () => checkout },
    $transaction: async (callback) => callback(tx),
  };
  const service = new PayFastService(prisma);
  service.config = () => ({ merchantId: "12345678", passphrase: "test", sandboxHost: "https://sandbox.payfast.co.za" });
  service.isAllowedPayFastIp = () => true;
  service.formSignature = () => "valid";
  service.safeEqual = () => true;
  service.validateItnWithPayFast = async () => true;
  const result = await service.handleItn({
    signature: "valid", merchant_id: "12345678", m_payment_id: "AS-test",
    amount_gross: "100.00", payment_status: "COMPLETE", pf_payment_id: "pf-1",
  }, "197.97.145.144");
  assert.deepEqual(result, { success: true, paymentStatus: "PAYFAST_PAID", providerPayoutStatus: "PENDING" });
  assert.equal(calls.filter(([name]) => name === "ledger").length, 3);
  assert.equal(calls.find(([name]) => name === "claim")[1].where.status, "PENDING");
  assert.deepEqual(calls.find(([name]) => name === "job-paid")[1].where.paymentStatus, { in: ["PAYFAST_PENDING", "UNPAID"] });
});


test("PayFast PENDING ITN leaves checkout open for the later COMPLETE callback", async () => {
  const checkout = {
    id: "checkout-pending", userId: "seeker-1", engagementId: "job-1",
    merchantPaymentId: "AS-pending", amount: new Prisma.Decimal("100.00"),
    status: "PENDING", saveCard: false, createdAt: new Date(),
    engagement: { providerId: "provider-1", requestId: "request-1" },
  };
  let transactionCalls = 0;
  const prisma = {
    payFastCardSetup: { findUnique: async () => null },
    payFastCheckout: { findUnique: async () => checkout },
    $transaction: async () => { transactionCalls += 1; },
  };
  const service = new PayFastService(prisma);
  service.config = () => ({ merchantId: "12345678", passphrase: "test", sandboxHost: "https://sandbox.payfast.co.za" });
  service.isAllowedPayFastIp = () => true;
  service.formSignature = () => "valid";
  service.safeEqual = () => true;
  service.validateItnWithPayFast = async () => true;
  const result = await service.handleItn({
    signature: "valid", merchant_id: "12345678", m_payment_id: "AS-pending",
    amount_gross: "100.00", payment_status: "PENDING", pf_payment_id: "pf-pending",
  }, "197.97.145.144");
  assert.deepEqual(result, { success: true, paymentStatus: "PENDING" });
  assert.equal(transactionCalls, 0);
});

test("concurrent saved-card charge cannot reserve a second checkout for the same job", async () => {
  const amount = new Prisma.Decimal("100.00");
  const service = new PayFastService({
    savedPaymentMethod: { findFirst: async () => ({ id: "card-1" }) },
    $transaction: async (callback) => callback({
      payFastCheckout: { create: async () => ({ id: "checkout-2" }) },
      jobEngagement: { updateMany: async () => ({ count: 0 }) },
    }),
  });
  service.config = () => ({ merchantId: "12345678", passphrase: "test" });
  service.getPayableJob = async () => ({ id: "job-1", paymentStatus: "UNPAID", finalAmountDue: amount });
  service.decryptToken = () => "saved-token";
  await assert.rejects(
    service.chargeSavedCard("seeker-1", "request-1", "card-1"),
    /Another payment session has already started/,
  );
});


test("PayFast saved-card setup ITN claims setup once before storing the token", async () => {
  const calls = [];
  const setup = { id: "setup-1", userId: "seeker-1", status: "PENDING", consentAt: new Date() };
  const prisma = {
    payFastCardSetup: { findUnique: async () => setup },
    $transaction: async (callback) => callback({
      payFastCardSetup: { updateMany: async (args) => { calls.push(["claim", args]); return { count: 0 }; } },
      savedPaymentMethod: { create: async () => { throw new Error("duplicate setup must not create a token"); } },
    }),
  };
  const service = new PayFastService(prisma);
  service.config = () => ({ merchantId: "12345678", passphrase: "test", sandboxHost: "https://sandbox.payfast.co.za" });
  service.isAllowedPayFastIp = () => true;
  service.formSignature = () => "valid";
  service.safeEqual = () => true;
  service.validateItnWithPayFast = async () => true;
  const result = await service.handleItn({
    signature: "valid", merchant_id: "12345678", m_payment_id: "AS-CARD-test",
    amount_gross: "0.00", payment_status: "COMPLETE", pf_payment_id: "pf-card-1", token: "token",
  }, "197.97.145.144");
  assert.deepEqual(result, { success: true, duplicate: true, cardSetup: true });
  assert.deepEqual(calls[0][1].where, { id: "setup-1", status: "PENDING" });
});


test("ambiguous PayFast saved-card response stays pending for ITN reconciliation", async () => {
  const originalFetch = globalThis.fetch;
  let transactionCount = 0;
  const amount = new Prisma.Decimal("100.00");
  const service = new PayFastService({
    savedPaymentMethod: { findFirst: async () => ({ id: "card-1" }) },
    $transaction: async (callback) => {
      transactionCount += 1;
      return callback({
        payFastCheckout: { create: async () => ({ id: "checkout-1", merchantPaymentId: "AS-ambiguous" }) },
        jobEngagement: { updateMany: async () => ({ count: 1 }) },
      });
    },
  });
  service.config = () => ({ merchantId: "12345678", passphrase: "test" });
  service.getPayableJob = async () => ({ id: "job-1", paymentStatus: "UNPAID", finalAmountDue: amount });
  service.decryptToken = () => "saved-token";
  service.apiSignature = () => "signature";
  globalThis.fetch = async () => ({ ok: false, json: async () => ({}) });
  try {
    const result = await service.chargeSavedCard("seeker-1", "request-1", "card-1");
    assert.equal(result.success, true);
    assert.equal(result.status, "PENDING_CONFIRMATION");
    assert.match(result.merchantPaymentId, /^AS-/);
    assert.equal(result.amount, "100.00");
    assert.equal(result.mode, "PAYFAST_SANDBOX");
    assert.equal(transactionCount, 1, "ambiguous response must not mark the checkout failed");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("PayFast PENDING card-setup ITN does not fail the setup before token confirmation", async () => {
  const setup = { id: "setup-pending", userId: "seeker-1", status: "PENDING", consentAt: new Date() };
  let writes = 0;
  const service = new PayFastService({
    payFastCardSetup: {
      findUnique: async () => setup,
      updateMany: async () => { writes += 1; return { count: 1 }; },
    },
  });
  service.config = () => ({ merchantId: "12345678", passphrase: "test", sandboxHost: "https://sandbox.payfast.co.za" });
  service.isAllowedPayFastIp = () => true;
  service.formSignature = () => "valid";
  service.safeEqual = () => true;
  service.validateItnWithPayFast = async () => true;
  const result = await service.handleItn({
    signature: "valid", merchant_id: "12345678", m_payment_id: "AS-CARD-pending",
    amount_gross: "0.00", payment_status: "PENDING",
  }, "197.97.145.144");
  assert.deepEqual(result, { success: true, cardSetup: true, status: "PENDING" });
  assert.equal(writes, 0);
});


test("production cannot bypass real payment confirmation through the simulator by default", async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousSimulation = process.env.PAYMENTS_SIMULATION_ENABLED;
  process.env.NODE_ENV = "production";
  delete process.env.PAYMENTS_SIMULATION_ENABLED;
  try {
    const service = new MarketplaceService({}, {});
    await assert.rejects(
      service.simulateJobPayment("seeker-1", "request-1"),
      /Simulated payments are disabled/,
    );
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousSimulation === undefined) delete process.env.PAYMENTS_SIMULATION_ENABLED;
    else process.env.PAYMENTS_SIMULATION_ENABLED = previousSimulation;
  }
});


test("reciprocal reviews lock the job row before counting both reviews for closeout", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => { calls.push("lock"); return []; },
    jobEngagement: {
      findUnique: async () => {
        calls.push("read-job");
        return {
          id: "job-1", requestId: "request-1", seekerId: "seeker-1", providerId: "provider-1",
          status: "COMPLETED", paymentStatus: "PAYFAST_PAID",
          request: { skillCategory: "Plumber" },
        };
      },
    },
    providerReview: {
      create: async () => ({ id: "provider-review" }),
      count: async () => 1,
    },
    seekerReview: {
      create: async () => ({ id: "seeker-review" }),
      count: async () => 1,
    },
    serviceRequest: {
      updateMany: async () => { calls.push("close-request"); return { count: 1 }; },
    },
  };
  const service = new MarketplaceService({ $transaction: async (callback) => callback(tx) }, {});
  const seekerResult = await service.submitProviderReview("seeker-1", "request-1", {
    skillRating: 5, platformRating: 5, comment: "Excellent work",
  });
  assert.equal(seekerResult.requestClosed, true);
  assert.deepEqual(calls.slice(0, 3), ["lock", "read-job", "close-request"]);
  calls.length = 0;
  const providerResult = await service.submitSeekerReview("provider-1", "request-1", {
    rating: 5, comment: "Clear communication",
  });
  assert.equal(providerResult.requestClosed, true);
  assert.deepEqual(calls.slice(0, 3), ["lock", "read-job", "close-request"]);
});

test("Android MATCHED_REQUEST uses a visible high-priority notification payload", async () => {
  const originalFetch = globalThis.fetch;
  let sentMessage;
  const notification = {
    id: "notification-1",
    userId: "provider-1",
    title: "Incoming AnySkill service request",
    body: "A new Plumber request is available.",
    data: { type: "MATCHED_REQUEST", requestId: "request-1", wave: 1 },
    attempts: 0,
  };
  const delivery = {
    id: "delivery-1",
    attempts: 0,
    pushDevice: {
      id: "device-1",
      platform: "android",
      expoPushToken: "ExponentPushToken[android-test-token]",
    },
  };
  const prisma = {
    appNotification: {
      findMany: async () => [notification],
      updateMany: async () => ({ count: 1 }),
      update: async () => undefined,
    },
    pushDevice: {
      findMany: async () => [delivery.pushDevice],
    },
    notificationDeviceDelivery: {
      createMany: async () => ({ count: 1 }),
      findMany: async () => [delivery],
      updateMany: async () => ({ count: 1 }),
      update: async () => undefined,
      groupBy: async () => [{ status: "ACCEPTED", _count: { _all: 1 } }],
    },
  };
  globalThis.fetch = async (_url, init) => {
    sentMessage = JSON.parse(init.body);
    return {
      ok: true,
      text: async () => JSON.stringify({ data: { status: "ok", id: "expo-ticket-1" } }),
    };
  };
  try {
    const service = new MarketplaceService(prisma, {});
    await service.dispatchPendingNotifications();
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(sentMessage.title, notification.title);
  assert.equal(sentMessage.body, notification.body);
  assert.deepEqual(sentMessage.data, notification.data);
  assert.equal(sentMessage.priority, "high");
  assert.equal(sentMessage.channelId, "incoming_requests");
  assert.equal(sentMessage.sound, "incoming_request.wav");
  assert.equal(sentMessage.categoryId, "incoming_request");
  assert.ok(sentMessage.ttl > 0);
  assert.equal(sentMessage.tag, "anyskill-matched-request-request-1");
  assert.equal(sentMessage.collapseId, "anyskill-matched-request-request-1");
});


test("Provider withdrawal expires the current match and immediately advances to the next Provider", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => [],
    providerResponse: {
      findFirst: async () => ({
        id: "response-1",
        request: { id: "request-1", seekerId: "seeker-1", status: "OPEN", matchingWave: 4 },
      }),
      updateMany: async (args) => { calls.push(["offer-update", args]); return { count: 1 }; },
    },
    requestMatch: {
      updateMany: async (args) => { calls.push(["match-expire", args]); return { count: 1 }; },
    },
    appNotification: {
      create: async (args) => { calls.push(["notification", args]); },
    },
    serviceRequest: {
      updateMany: async (args) => { calls.push(["request-next", args]); return { count: 1 }; },
    },
  };
  const service = new MarketplaceService({ $transaction: async (callback) => callback(tx) }, {});
  service.dispatchNextWave = async (...args) => {
    calls.push(["dispatch", args]);
    return { notified: 1, wave: 5 };
  };

  const result = await service.withdrawProviderOffer("provider-1", "request-1", "response-1");

  assert.deepEqual(result, {
    success: true,
    requestId: "request-1",
    responseId: "response-1",
    status: "WITHDRAWN",
    matching: { notified: 1, wave: 5 },
  });
  assert.deepEqual(calls.find(([name]) => name === "match-expire")[1], {
    where: { requestId: "request-1", providerId: "provider-1", status: { in: ["NOTIFIED", "RESPONDED"] } },
    data: { status: "EXPIRED" },
  });
  assert.deepEqual(calls.find(([name]) => name === "request-next")[1].data, {
    matchingNextAt: null,
    matchingExhaustedAt: null,
  });
  assert.deepEqual(calls.find(([name]) => name === "dispatch")[1], ["request-1", 5]);
  assert.ok(calls.findIndex(([name]) => name === "notification") < calls.findIndex(([name]) => name === "dispatch"));
});


// Regression coverage for the latest marketplace edge-case fixes.
test("estimate notification reports the hours from the newly submitted estimate", async () => {
  const notifications = [];
  const tx = {
    jobEngagement: {
      findUnique: async () => ({
        id: "job-1", requestId: "request-1", providerId: "provider-1",
        seekerId: "seeker-1", status: "ASSESSMENT_PENDING",
        assessmentRequired: true, assessmentCompletedAt: new Date(),
        hourlyRate: new Prisma.Decimal("250.00"),
      }),
      updateMany: async () => ({ count: 1 }),
      findUniqueOrThrow: async () => ({ id: "job-1", status: "ESTIMATE_SUBMITTED" }),
    },
    appNotification: { create: async ({ data }) => { notifications.push(data); } },
  };

  await serviceWith(tx).submitEstimate("provider-1", "request-1", {
    estimatedHours: 2.5,
    notes: "Replace the damaged valve and test the connection.",
  });

  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].userId, "seeker-1");
  assert.match(notifications[0].body, /2\.5 hours of work/);
  assert.match(notifications[0].body, /R 625\.00/);
});

test("marking a notification read is idempotent and never updates another user's notification", async () => {
  const calls = [];
  const service = new MarketplaceService({
    appNotification: {
      findFirst: async ({ where }) => {
        calls.push(["find", where]);
        return where.id === "already-read"
          ? { id: "already-read", readAt: new Date("2026-12-01T10:00:00Z") }
          : where.id === "unread"
            ? { id: "unread", readAt: null }
            : null;
      },
      updateMany: async (args) => { calls.push(["update", args]); return { count: 1 }; },
    },
  }, {});

  assert.deepEqual(await service.markNotificationRead("user-1", "already-read"), { success: true });
  assert.deepEqual(await service.markNotificationRead("user-1", "unread"), { success: true });
  assert.equal(calls.filter(([name]) => name === "update").length, 1);
  assert.deepEqual(calls.find(([name]) => name === "update")[1].where, {
    id: "unread", userId: "user-1", readAt: null,
  });
  await assert.rejects(
    service.markNotificationRead("user-1", "belongs-to-someone-else"),
    (error) => error.getStatus?.() === 404,
  );
  assert.deepEqual(calls.at(-1), ["find", { id: "belongs-to-someone-else", userId: "user-1" }]);
});

test("Provider-favour dispute resolution records pending 90/10 ledger obligations without claiming payment", async () => {
  const calls = [];
  const dispute = {
    id: "dispute-1", engagementId: "job-1", status: "UNDER_REVIEW",
    engagement: {
      id: "job-1", requestId: "request-1", seekerId: "seeker-1",
      providerId: "provider-1", status: "DISPUTED",
      estimatedTotal: new Prisma.Decimal("100.00"),
      paymentStatus: "UNPAID",
    },
  };
  const tx = {
    $queryRaw: async () => [],
    jobDispute: {
      findUnique: async () => dispute,
      updateMany: async (args) => { calls.push(["dispute", args]); return { count: 1 }; },
    },
    jobCompletionSubmission: {
      findFirst: async () => ({ id: "submission-1" }),
      updateMany: async (args) => { calls.push(["submission", args]); return { count: 1 }; },
    },
    jobCostAdjustment: {
      aggregate: async () => ({ _sum: { requestedAmount: new Prisma.Decimal("5.00") } }),
    },
    jobEngagement: { updateMany: async (args) => { calls.push(["job", args]); return { count: 1 }; } },
    serviceRequest: { updateMany: async (args) => { calls.push(["request", args]); return { count: 1 }; } },
    jobFinancialTransaction: { createMany: async (args) => { calls.push(["ledger", args]); } },
    appNotification: { createMany: async (args) => { calls.push(["notifications", args]); } },
    staffAuditLog: { create: async (args) => { calls.push(["audit", args]); } },
  };

  const result = await serviceWith(tx).resolveJobDispute("staff-1", "dispute-1", {
    outcome: "PROVIDER",
    note: "Evidence confirms the agreed work was completed.",
  });

  assert.equal(result.jobStatus, "COMPLETED");
  assert.equal(result.finalAmountDue, "105.00");
  assert.equal(result.providerPayoutAmount, "94.50");
  assert.equal(result.platformCommissionAmount, "10.50");
  assert.equal(result.paymentStatus, "UNPAID");
  assert.equal(result.successfulDebit, false);
  assert.equal(result.providerPayoutStatus, "NOT_SENT");

  const jobUpdate = calls.find(([name]) => name === "job")[1];
  assert.equal(jobUpdate.data.status, "COMPLETED");
  assert.equal(jobUpdate.data.finalAmountDue.toFixed(2), "105.00");
  assert.ok(jobUpdate.data.finalApprovedAt instanceof Date);

  const ledger = calls.find(([name]) => name === "ledger")[1].data;
  assert.deepEqual(ledger.map((entry) => entry.transactionType), [
    "SEEKER_PAYMENT", "PROVIDER_PAYOUT", "PLATFORM_COMMISSION",
  ]);
  assert.deepEqual(ledger.map((entry) => entry.status), ["PENDING", "PENDING", "PENDING"]);
  assert.deepEqual(ledger.map((entry) => entry.amount.toFixed(2)), ["105.00", "94.50", "10.50"]);
  assert.deepEqual(ledger.map((entry) => entry.idempotencyKey), [
    "job-1:SEEKER_PAYMENT", "job-1:PROVIDER_PAYOUT", "job-1:PLATFORM_COMMISSION",
  ]);

  // Dispute resolution writes general outcome notifications and financial-status
  // notifications in separate createMany calls. Inspect every batch rather than
  // accidentally asserting against only the first (general) notification batch.
  const notifications = calls.filter(([name]) => name === "notifications").flatMap(([, args]) => args.data);
  const providerNotification = notifications.find((item) => item.userId === "provider-1" && item.data.type === "JOB_EARNINGS_RECORDED");
  assert.ok(providerNotification);
  assert.match(providerNotification.body, /debit is awaiting successful confirmation/);
  assert.match(providerNotification.body, /bank payout has not been processed/);
  assert.equal(providerNotification.data.providerPayoutAmount, "94.50");
  const seekerNotification = notifications.find((item) => item.userId === "seeker-1" && item.data.type === "JOB_COMPLETED_PAYMENT_PENDING");
  assert.ok(seekerNotification);
  assert.equal(seekerNotification.data.successfulDebit, false);
});

test("incoming request status polling uses a minimal provider-scoped availability query", async () => {
  const calls = [];
  let matchingRequest = { id: "request-1" };
  const service = new MarketplaceService({
    serviceRequest: {
      findFirst: async (args) => {
        calls.push(args);
        return matchingRequest;
      },
    },
  }, {});

  assert.deepEqual(
    await service.getIncomingRequestStatus("provider-1", "request-1"),
    { available: true },
  );
  assert.deepEqual(calls[0], {
    where: {
      id: "request-1",
      status: "OPEN",
      matches: { some: { providerId: "provider-1", status: { in: ["NOTIFIED", "RESPONDED"] } } },
      providerResponses: { none: { providerId: "provider-1" } },
    },
    select: { id: true },
  });

  matchingRequest = null;
  assert.deepEqual(
    await service.getIncomingRequestStatus("provider-1", "request-1"),
    { available: false },
  );
});

test("background incoming request discovery returns only minimal eligible request IDs", async () => {
  const calls = [];
  const prisma = {
    serviceRequest: {
      findMany: async (args) => {
        calls.push(args);
        return [{ id: "request-1" }];
      },
    },
  };
  const service = new MarketplaceService(prisma, {});

  assert.deepEqual(
    await service.listAvailableIncomingRequestIds("provider-1"),
    { items: [{ id: "request-1" }] },
  );
  assert.deepEqual(calls[0], {
    where: {
      status: "OPEN",
      matches: { some: { providerId: "provider-1", status: { in: ["NOTIFIED", "RESPONDED"] } } },
      providerResponses: { none: { providerId: "provider-1" } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
    select: { id: true },
  });
});

test("request creation rejects a second active request while holding the Seeker row lock", async () => {
  const calls = [];
  const service = new MarketplaceService({
    user: { findUnique: async () => ({ identityVerification: "VERIFIED" }) },
    $transaction: async (callback) => callback({
      $queryRaw: async () => { calls.push("lock-seeker"); return []; },
      user: { findUnique: async () => ({ identityVerification: "VERIFIED" }) },
      serviceRequest: {
        findFirst: async (args) => {
          calls.push(["find-active", args]);
          return { id: "existing-request", title: "Existing job", status: "OPEN" };
        },
        create: async () => { throw new Error("must not create a second active request"); },
      },
    }),
  }, {});

  await assert.rejects(
    service.createRequest("seeker-1", {
      title: "Repair another tap",
      skillCategory: "plumber",
      description: "A second repair request",
      deliveryMode: "REMOTE",
    }),
    (error) => error.getResponse?.()?.code === "SEEKER_ACTIVE_REQUEST_EXISTS",
  );
  assert.equal(calls[0], "lock-seeker");
  assert.deepEqual(calls[1][1].where, {
    seekerId: "seeker-1",
    OR: [
      { status: "OPEN" },
      { jobEngagement: { is: { status: { in: [
        "ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED",
        "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED",
      ] } } } },
    ],
  });
});

test("seeker journey polling uses a narrow query for open, active and current requests", async () => {
  let query;
  const service = new MarketplaceService({
    serviceRequest: {
      findMany: async (args) => {
        query = args;
        return [{
          id: "request-current",
          title: "Repair a tap",
          skillCategory: "plumber",
          description: "Leaking tap",
          deliveryMode: "ONSITE",
          location: "Johannesburg",
          latitude: -26.2,
          longitude: 28.0,
          pickupLocation: null,
          pickupLatitude: null,
          pickupLongitude: null,
          destinationLocation: null,
          destinationLatitude: null,
          destinationLongitude: null,
          tripDistanceKm: null,
          status: "CLOSED",
          createdAt: new Date("2026-12-12T10:00:00.000Z"),
          matchingStartedAt: new Date("2026-12-12T10:00:00.000Z"),
          preferredStartAt: null,
          matchingWave: 1,
          matchingNextAt: null,
          matchingExhaustedAt: null,
          _count: { matches: 1 },
          jobEngagement: {
            id: "engagement-1",
            responseId: "response-1",
            providerId: "provider-1",
            status: "IN_PROGRESS",
            paymentStatus: "UNPAID",
            finalAmountDue: null,
            hourlyRate: 250,
            perKilometreRate: null,
            tripDistanceKm: null,
            assessmentFee: 0,
            assessmentRequired: true,
            seekerArrivalConfirmedAt: null,
            estimatedHours: 1,
            estimatedTotal: 250,
            estimateNotes: null,
            providerEnRouteAt: null,
            providerArrivedAt: null,
            assessmentStartedAt: null,
            assessmentCompletedAt: null,
            workStartedAt: new Date("2026-12-12T10:30:00.000Z"),
            workAccumulatedMs: 0,
            workSegmentStartedAt: new Date("2026-12-12T10:30:00.000Z"),
            workPausedAt: null,
            workEndedAt: null,
            review: null,
            seekerReview: null,
            completionSubmissions: [],
          },
          providerResponses: [{
            id: "response-1",
            providerId: "provider-1",
            status: "SELECTED",
            message: null,
            createdAt: new Date("2026-12-12T10:00:00.000Z"),
            hourlyRateAtOffer: 250,
            perKilometreRateAtOffer: null,
            assessmentFeeAtOffer: 0,
            assessmentRequiredAtOffer: true,
            provider: {
              phone: "+27123456789",
              providerProfile: {
                publicName: "Provider",
                hourlyRate: 250,
                assessmentFee: 0,
                skillCategories: ["plumber"],
                serviceAreas: ["Johannesburg"],
                deliveryModes: ["ONSITE"],
                isAvailable: true,
                liveLatitude: -26.2,
                liveLongitude: 28.0,
                liveLocationUpdatedAt: new Date(),
              },
            },
          }],
        }];
      },
    },
  }, {});

  const result = await service.listMyRequestUpdates("seeker-1", "request-current");

  assert.deepEqual(query.where, {
    seekerId: "seeker-1",
    OR: [
      { status: "OPEN" },
      { jobEngagement: { is: { status: { in: [
        "ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED",
        "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED",
      ] } } } },
      { id: "request-current" },
    ],
  });
  assert.equal(query.take, undefined);
  assert.equal(query.select.jobEngagement.select.adjustments.take, undefined);
  assert.equal(query.select.jobEngagement.select.disputes.take, 1);
  assert.equal(query.select.jobEngagement.select.disputes.include.messages.take, undefined);
  assert.equal(query.select.jobEngagement.select.completionSubmissions.select.evidenceAssets.select.id, true);
  assert.equal(result[0].jobEngagement.serverNow != null, true);
  assert.equal(result[0].providerResponses[0].provider.providerProfile.liveLatitude, -26.2);
});

test("provider job polling limits the query to active and current selected jobs", async () => {
  let query;
  const service = new MarketplaceService({
    jobEngagement: {
      findMany: async (args) => { query = args; return []; },
    },
  }, {});

  assert.deepEqual(await service.listMyJobUpdates("provider-1", "request-1"), []);
  assert.deepEqual(query.where, {
    providerId: "provider-1",
    response: { is: { providerId: "provider-1", status: "SELECTED" } },
    OR: [
      { status: { in: [
        "ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_REJECTED",
        "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED",
      ] } },
      { requestId: "request-1" },
    ],
  });
  assert.equal(query.include.adjustments.take, undefined);
  assert.deepEqual(query.include.completionSubmissions.where, { status: "PENDING" });
  assert.equal(query.include.completionSubmissions.take, 1);
  assert.equal(query.include.disputes.take, 1);
  assert.equal(query.include.disputes.include.messages.take, undefined);
});

test("marketplace request activity aggregates are cached and concurrent misses are shared", async () => {
  let countCalls = 0;
  let groupCalls = 0;
  const service = new MarketplaceService({
    serviceRequest: {
      count: async () => { countCalls += 1; return 42; },
      groupBy: async () => {
        groupCalls += 1;
        return [{ skillCategory: "plumber", _count: { _all: 12 } }];
      },
    },
  }, {});

  const [first, second] = await Promise.all([
    service.getRequestActivityStats(),
    service.getRequestActivityStats(),
  ]);
  assert.deepEqual(first, {
    overallRequestCount: 42,
    requestCountsBySkill: [{ skillCategory: "plumber", _count: { _all: 12 } }],
  });
  assert.deepEqual(second, first);
  assert.deepEqual(await service.getRequestActivityStats(), first);
  assert.equal(countCalls, 1);
  assert.equal(groupCalls, 1);
});

test("onsite matching uses PostGIS radius and freshness filters before ranking", async () => {
  let spatialQuery;
  let profileQuery;
  const service = new MarketplaceService({
    $queryRaw: async (query) => { spatialQuery = query; return [{ user_id: "provider-1" }]; },
    providerProfile: {
      findMany: async (args) => { profileQuery = args; return []; },
    },
  }, {});

  assert.deepEqual(await service.rankedProviders({
    id: "request-1",
    seekerId: "seeker-1",
    skillCategory: "plumber",
    location: "Johannesburg",
    latitude: -26.2,
    longitude: 28.0,
    deliveryMode: "ONSITE",
    searchRadiusKm: 10,
  }), []);

  assert.match(spatialQuery.sql, /ST_DWithin/);
  assert.ok(spatialQuery.values.includes(-26.2));
  assert.ok(spatialQuery.values.includes(28));
  assert.ok(spatialQuery.values.includes(10_000));
  assert.equal(profileQuery.where.isAvailable, true);
  assert.deepEqual(profileQuery.where.userId, { in: ["provider-1"], not: "seeker-1" });
  assert.deepEqual(profileQuery.where.user.is.providerSkills.some, {
    category: "plumber", status: "APPROVED", isPaused: false,
  });
  assert.deepEqual(profileQuery.select.user.select.providerSkills.where, {
    category: "plumber", status: "APPROVED", isPaused: false,
  });
});

test("remote matching does not require a live GPS fix", async () => {
  let query;
  const service = new MarketplaceService({
    providerProfile: {
      findMany: async (args) => { query = args; return []; },
    },
  }, {});

  assert.deepEqual(await service.rankedProviders({
    id: "request-2",
    seekerId: "seeker-1",
    skillCategory: "tutor",
    location: null,
    latitude: null,
    longitude: null,
    deliveryMode: "REMOTE",
    searchRadiusKm: 10,
  }), []);
  assert.equal("liveLatitude" in query.where, false);
  assert.equal("liveLongitude" in query.where, false);
  assert.equal("liveLocationUpdatedAt" in query.where, false);
});

test("activity history queries return list fields without loading full job details", async () => {
  let seekerQuery;
  let providerQuery;
  const service = new MarketplaceService({
    serviceRequest: {
      findMany: async (args) => { seekerQuery = args; return []; },
    },
    jobEngagement: {
      findMany: async (args) => { providerQuery = args; return []; },
    },
  }, {});

  assert.deepEqual(await service.listMyRequestActivities("seeker-1"), { items: [], nextCursor: null });
  assert.deepEqual(await service.listMyJobActivities("provider-1"), { items: [], nextCursor: null });
  assert.deepEqual(seekerQuery.where, { seekerId: "seeker-1" });
  assert.equal(seekerQuery.take, 51);
  assert.equal(seekerQuery.cursor, undefined);
  assert.equal(seekerQuery.select.jobEngagement.select.status, true);
  assert.equal(seekerQuery.select.providerResponses, undefined);
  assert.equal(seekerQuery.select.jobEngagement.select.disputes, undefined);
  assert.deepEqual(providerQuery.where, {
    providerId: "provider-1",
    response: { is: { providerId: "provider-1", status: "SELECTED" } },
  });
  assert.equal(providerQuery.take, 51);
  assert.equal(providerQuery.cursor, undefined);
  assert.equal(providerQuery.select.request.select.id, true);
  assert.equal(providerQuery.select.adjustments, undefined);
  assert.equal(providerQuery.select.disputes, undefined);
  assert.equal(providerQuery.select.completionSubmissions, undefined);
});

test("activity history pages are bounded and return a stable next cursor", async () => {
  let seekerQuery;
  let providerQuery;
  const seekerRows = Array.from({ length: 51 }, (_, index) => ({ id: `request-${index}` }));
  const providerRows = Array.from({ length: 51 }, (_, index) => ({
    id: `job-${index}`, request: { skillCategory: "Plumber" },
  }));
  const service = new MarketplaceService({
    serviceRequest: {
      findMany: async (args) => { seekerQuery = args; return seekerRows; },
    },
    jobEngagement: {
      findMany: async (args) => { providerQuery = args; return providerRows; },
    },
  }, {});

  const seekerPage = await service.listMyRequestActivities("seeker-1", "cursor-request");
  const providerPage = await service.listMyJobActivities("provider-1", "cursor-job");
  assert.equal(seekerPage.items.length, 50);
  assert.equal(seekerPage.nextCursor, "request-49");
  assert.equal(seekerQuery.take, 51);
  assert.deepEqual(seekerQuery.cursor, { id: "cursor-request" });
  assert.equal(seekerQuery.skip, 1);
  assert.equal(providerPage.items.length, 50);
  assert.equal(providerPage.nextCursor, "job-49");
  assert.equal(providerQuery.take, 51);
  assert.deepEqual(providerQuery.cursor, { id: "cursor-job" });
  assert.equal(providerQuery.skip, 1);
});

test("activity detail queries are scoped to one request owned by the current account", async () => {
  let seekerQuery;
  let providerQuery;
  const service = new MarketplaceService({
    serviceRequest: {
      findMany: async (args) => { seekerQuery = args; return []; },
    },
    jobEngagement: {
      findMany: async (args) => { providerQuery = args; return []; },
    },
  }, {});

  assert.deepEqual(await service.listMyRequests("seeker-1", "request-1"), []);
  assert.deepEqual(await service.listMyJobs("provider-1", "request-1"), []);
  assert.deepEqual(seekerQuery.where, { seekerId: "seeker-1", id: "request-1" });
  assert.deepEqual(providerQuery.where, {
    providerId: "provider-1",
    request: { is: { id: "request-1" } },
    response: { is: { providerId: "provider-1", status: "SELECTED" } },
  });
});

test("service chat loads the newest 200 messages and returns them oldest-to-newest", async () => {
  let query;
  const newestFirst = [
    { id: "message-new", senderId: "provider-1", body: "Newest message", createdAt: new Date("2026-12-12T10:02:00.000Z") },
    { id: "message-old", senderId: "seeker-1", body: "Older message", createdAt: new Date("2026-12-12T10:01:00.000Z") },
  ];
  const service = new MarketplaceService({
    jobEngagement: {
      findUnique: async () => ({ seekerId: "seeker-1", providerId: "provider-1" }),
    },
    serviceChatMessage: {
      findMany: async (args) => { query = args; return newestFirst; },
    },
  }, {});

  const result = await service.listServiceChatMessages("seeker-1", "request-1");

  assert.deepEqual(query, {
    where: { requestId: "request-1" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 201,
    select: { id: true, senderId: true, body: true, createdAt: true },
  });
  assert.deepEqual(result.messages.map((message) => ({ id: message.id, isMine: message.isMine })), [
    { id: "message-old", isMine: true },
    { id: "message-new", isMine: false },
  ]);
});

test("service chat history returns chronological cursor pages and ownership flags", async () => {
  const requestId = "11111111-1111-4111-8111-111111111111";
  const cursorId = "22222222-2222-4222-8222-222222222222";
  const sameTimeOlderId = "11111111-1111-4111-8111-111111111112";
  const olderId = "33333333-3333-4333-8333-333333333333";
  const cursorDate = new Date("2026-12-01T10:00:00.000Z");
  const olderDate = new Date("2026-12-01T09:00:00.000Z");
  let query;
  const service = new MarketplaceService({
    jobEngagement: { findUnique: async () => ({ seekerId: "seeker-1", providerId: "provider-1" }) },
    serviceChatMessage: {
      findFirst: async () => ({ id: cursorId, createdAt: cursorDate }),
      findMany: async (args) => {
        query = args;
        return [
          { id: sameTimeOlderId, senderId: "provider-1", body: "Same-time earlier", createdAt: cursorDate },
          { id: olderId, senderId: "provider-1", body: "Oldest", createdAt: olderDate },
        ];
      },
    },
  }, {});

  const page = await service.listServiceChatMessages("seeker-1", requestId, cursorId);

  assert.equal(query.take, 201);
  assert.deepEqual(query.where.OR, [
    { createdAt: { lt: cursorDate } },
    { createdAt: cursorDate, id: { lt: cursorId } },
  ]);
  assert.deepEqual(page, {
    messages: [
      { id: olderId, senderId: "provider-1", body: "Oldest", createdAt: olderDate, isMine: false },
      { id: sameTimeOlderId, senderId: "provider-1", body: "Same-time earlier", createdAt: cursorDate, isMine: false },
    ],
    hasOlder: false,
  });
});

test("service chat rejects a pagination cursor from another conversation", async () => {
  const requestId = "11111111-1111-4111-8111-111111111111";
  const foreignCursorId = "44444444-4444-4444-8444-444444444444";
  let messagesQueried = false;
  const service = new MarketplaceService({
    jobEngagement: { findUnique: async () => ({ seekerId: "seeker-1", providerId: "provider-1" }) },
    serviceChatMessage: {
      findFirst: async () => null,
      findMany: async () => { messagesQueried = true; return []; },
    },
  }, {});

  await assert.rejects(
    service.listServiceChatMessages("provider-1", requestId, foreignCursorId),
    (error) => error.getStatus?.() === 400,
  );
  assert.equal(messagesQueried, false);
});


test("Customer can schedule a request after five minutes when no Provider has been matched", async () => {
  const calls = [];
  const now = new Date();
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: {
      findUnique: async () => ({
        id: "request-scheduled", seekerId: "seeker-1", title: "Repair a tap", status: "OPEN",
        matchingStartedAt: new Date(now.getTime() - 6 * 60 * 1000), scheduledAt: null,
        _count: { matches: 0 }, providerResponses: [],
      }),
      updateMany: async (args) => { calls.push(args); return { count: 1 }; },
    },
  };
  const service = new MarketplaceService({ $transaction: async (callback) => callback(tx) }, {});
  service.dispatchNextWave = async () => ({ notified: 2, wave: 1, scheduled: true });
  service.dispatchPendingNotifications = async () => undefined;

  const preferredStartAt = new Date(Date.now() + 60 * 60 * 1000);
  const result = await service.scheduleRequest("seeker-1", "request-scheduled", {
    preferredStartAt: preferredStartAt.toISOString(),
  });

  assert.equal(result.success, true);
  assert.equal(result.matching.notified, 2);
  assert.equal(calls[0].data.scheduledAt instanceof Date, true);
  assert.equal(calls[0].data.preferredStartAt.toISOString(), preferredStartAt.toISOString());
});

test("Customer cannot schedule before five minutes or after a Provider has already been matched", async () => {
  const buildService = ({ elapsedMs, matchCount }) => {
    const tx = {
      $queryRaw: async () => [],
      serviceRequest: {
        findUnique: async () => ({
          id: "request-scheduled", seekerId: "seeker-1", status: "OPEN",
          matchingStartedAt: new Date(Date.now() - elapsedMs), scheduledAt: null,
          _count: { matches: matchCount }, providerResponses: [],
        }),
      },
    };
    return new MarketplaceService({ $transaction: async (callback) => callback(tx) }, {});
  };
  const preferredStartAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  await assert.rejects(
    buildService({ elapsedMs: 4 * 60 * 1000, matchCount: 0 }).scheduleRequest("seeker-1", "request-scheduled", { preferredStartAt }),
    (error) => error.getStatus?.() === 409,
  );
  await assert.rejects(
    buildService({ elapsedMs: 6 * 60 * 1000, matchCount: 1 }).scheduleRequest("seeker-1", "request-scheduled", { preferredStartAt }),
    (error) => error.getStatus?.() === 409,
  );
});

test("Scheduled dispatch creates a match and push notification for every qualifying Provider", async () => {
  const now = new Date();
  const preferredStartAt = new Date(now.getTime() + 60 * 60 * 1000);
  const calls = [];
  const request = {
    id: "request-broadcast", seekerId: "seeker-1", skillCategory: "Plumber", status: "OPEN",
    matchingWave: 0, matchingStartedAt: now, scheduledAt: now, preferredStartAt,
  };
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: {
      findUnique: async () => request,
      update: async (args) => { calls.push(["request-update", args]); },
    },
    providerResponse: { findFirst: async () => null },
    requestMatch: {
      findMany: async () => [],
      findFirst: async () => null,
      create: async (args) => { calls.push(["match", args]); },
    },
    providerSkill: {
      findMany: async () => [{ category: "Plumber", details: { yearsOfExperience: 5 } }],
    },
    jobEngagement: { findFirst: async () => null },
    appNotification: { create: async (args) => { calls.push(["notification", args]); } },
  };
  const prisma = {
    serviceRequest: { findUnique: async () => ({
      ...request, location: null, latitude: -26.2, longitude: 28, pickupLatitude: null,
      pickupLongitude: null, searchRadiusKm: 10, deliveryMode: "REMOTE", drivingServiceType: null,
    }) },
    $transaction: async (callback) => callback(tx),
  };
  const service = new MarketplaceService(prisma, {});
  service.rankedProviders = async () => [
    { userId: "provider-a", score: 10000 },
    { userId: "provider-b", score: 9999 },
  ];

  const result = await service.dispatchNextWave("request-broadcast", 1);

  assert.equal(result.notified, 2);
  assert.equal(calls.filter(([name]) => name === "match").length, 2);
  const notifications = calls.filter(([name]) => name === "notification");
  assert.equal(notifications.length, 2);
  assert.ok(notifications.every(([, item]) => item.data.data.scheduled === true));
  assert.ok(notifications.every(([, item]) => item.data.data.preferredStartAt === preferredStartAt.toISOString()));
});

test("Only the first Provider can accept a scheduled request while the Customer reviews the offer", async () => {
  const tx = {
    $queryRaw: async () => [],
    serviceRequest: {
      findUnique: async () => ({
        id: "request-broadcast", seekerId: "seeker-1", skillCategory: "Plumber", status: "OPEN",
        scheduledAt: new Date(), preferredStartAt: new Date(Date.now() + 60 * 60 * 1000),
      }),
    },
    requestMatch: {
      findUnique: async () => ({ id: "match-provider-b", status: "NOTIFIED", notifiedAt: new Date() }),
    },
    providerResponse: {
      findFirst: async () => ({ id: "offer-provider-a" }),
      create: async () => { throw new Error("A second offer must not be created."); },
    },
  };

  await assert.rejects(
    serviceWith(tx).respondToRequest("provider-b", "request-broadcast"),
    (error) => error.getStatus?.() === 409 && /already accepted/.test(error.message),
  );
});
