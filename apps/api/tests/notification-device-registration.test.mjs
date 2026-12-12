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
