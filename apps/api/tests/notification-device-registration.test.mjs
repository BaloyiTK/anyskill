import test from "node:test";
import assert from "node:assert/strict";
import { MarketplaceService } from "../dist/marketplace/marketplace.service.js";

test("push device unregistration is scoped to the authenticated account and installation", async () => {
  let query;
  const service = new MarketplaceService({
    pushDevice: {
      deleteMany: async (args) => {
        query = args;
        return { count: 1 };
      },
    },
  }, {});

  const result = await service.unregisterPushDevice("user-1", "installation-1");

  assert.deepEqual(query, {
    where: { userId: "user-1", installationId: "installation-1" },
  });
  assert.deepEqual(result, { removed: true });
});

test("push device unregistration is safe when the installation is already absent", async () => {
  const service = new MarketplaceService({
    pushDevice: { deleteMany: async () => ({ count: 0 }) },
  }, {});

  assert.deepEqual(
    await service.unregisterPushDevice("user-1", "installation-1"),
    { removed: false },
  );
});


test("a returning installation reactivates its Expo token after a prior DeviceNotRegistered response", async () => {
  let updateArgs;
  const service = new MarketplaceService({
    pushDevice: {
      findUnique: async () => ({ id: "device-1" }),
      update: async (args) => {
        updateArgs = args;
        return { id: "device-1", platform: "android", lastSeenAt: new Date() };
      },
    },
  }, {});

  await service.registerPushDevice("user-1", {
    expoPushToken: "ExponentPushToken[valid-token]",
    installationId: "00000000-0000-4000-8000-000000000001",
    platform: "android",
  });

  assert.equal(updateArgs.where.id, "device-1");
  assert.equal(updateArgs.data.isActive, true);
  assert.equal(updateArgs.data.userId, "user-1");
});

test("a new installation is active when its push token is first registered", async () => {
  let upsertArgs;
  const service = new MarketplaceService({
    pushDevice: {
      findUnique: async () => null,
      upsert: async (args) => {
        upsertArgs = args;
        return { id: "device-2", platform: "ios", lastSeenAt: new Date() };
      },
    },
  }, {});

  await service.registerPushDevice("user-2", {
    expoPushToken: "ExpoPushToken[another-valid-token]",
    installationId: "00000000-0000-4000-8000-000000000002",
    platform: "ios",
  });

  assert.equal(upsertArgs.create.userId, "user-2");
  assert.equal(upsertArgs.update.isActive, true);
});


test("activity history APIs use stable creation-time ordering for cursor pagination", async () => {
  let requestArgs;
  let jobArgs;
  const service = new MarketplaceService({
    serviceRequest: {
      findMany: async (args) => { requestArgs = args; return []; },
    },
    jobEngagement: {
      findMany: async (args) => { jobArgs = args; return []; },
    },
  }, {});

  await service.listMyRequestActivities("seeker-1", "request-cursor");
  await service.listMyJobActivities("provider-1", "job-cursor");

  const expectedOrder = [{ createdAt: "desc" }, { id: "desc" }];
  assert.deepEqual(requestArgs.orderBy, expectedOrder);
  assert.deepEqual(jobArgs.orderBy, expectedOrder);
  assert.equal(requestArgs.take, 51);
  assert.equal(jobArgs.take, 51);
  assert.deepEqual(requestArgs.cursor, { id: "request-cursor" });
  assert.deepEqual(jobArgs.cursor, { id: "job-cursor" });
  assert.equal(requestArgs.skip, 1);
  assert.equal(jobArgs.skip, 1);
});

test("missing Expo receipts are deferred so later accepted tickets can be polled", async () => {
  const dueAt = new Date(Date.now() - 60_000);
  let query;
  const updates = [];
  const service = new MarketplaceService({
    notificationDeviceDelivery: {
      findMany: async (args) => {
        query = args;
        return [{
          id: "delivery-1",
          notificationId: "notification-1",
          pushDeviceId: "device-1",
          expoTicketId: "ticket-1",
          acceptedAt: dueAt,
        }];
      },
      update: async (args) => { updates.push(args); return {}; },
    },
  }, {});

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ data: {} }),
  });
  try {
    await service.pollExpoPushReceipts();
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(query.where.status, "ACCEPTED");
  assert.equal(query.where.nextAttemptAt.lte instanceof Date, true);
  assert.deepEqual(query.orderBy, [{ nextAttemptAt: "asc" }, { acceptedAt: "asc" }]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].where.id, "delivery-1");
  assert.equal(updates[0].data.lastError, "Expo receipt is not available yet; retry scheduled.");
  assert.ok(updates[0].data.nextAttemptAt.getTime() > Date.now() + 4 * 60_000);
});

test("receipt polling network failures defer unchecked tickets instead of hot-looping", async () => {
  let deferred;
  const service = new MarketplaceService({
    notificationDeviceDelivery: {
      findMany: async () => [{
        id: "delivery-2",
        notificationId: "notification-2",
        pushDeviceId: "device-2",
        expoTicketId: "ticket-2",
        acceptedAt: new Date(Date.now() - 60_000),
      }],
      updateMany: async (args) => { deferred = args; return { count: 1 }; },
    },
  }, {});

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("temporary network failure"); };
  try {
    await service.pollExpoPushReceipts();
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(deferred.where.id, { in: ["delivery-2"] });
  assert.equal(deferred.where.status, "ACCEPTED");
  assert.equal(deferred.where.receiptCheckedAt, null);
  assert.ok(deferred.data.nextAttemptAt.getTime() > Date.now() + 4 * 60_000);
});
