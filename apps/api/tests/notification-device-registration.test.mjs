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
