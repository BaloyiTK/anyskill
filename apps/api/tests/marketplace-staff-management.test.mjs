import test from "node:test";
import assert from "node:assert/strict";
import { MarketplaceRolesService } from "../dist/marketplace/marketplace-roles.service.js";

const forbidden = (fn, message) => assert.rejects(fn, (error) => error?.status === 403 && (!message || error.message.includes(message)));
const badRequest = (fn) => assert.rejects(fn, (error) => error?.status === 400);

test("staff creation rejects assigning the reserved Super Administrator role", async () => {
  const service = new MarketplaceRolesService({}, {});
  await forbidden(() => service.createStaffMember("admin-1", "person@example.com", "SUPER_ADMIN"), "provisioned separately");
});

test("staff creation prevents an administrator from granting themselves staff access", async () => {
  const service = new MarketplaceRolesService({ user: { findUnique: async () => ({ id: "admin-1", email: "admin@example.com" }) } }, {});
  await forbidden(() => service.createStaffMember("admin-1", "admin@example.com", "SUPPORT_AGENT"), "yourself");
});

test("staff creation records the actor, target, and assigned role in the audit log", async () => {
  const calls = [];
  const target = { id: "user-2", email: "person@example.com" };
  const tx = {
    staffMembership: { create: async ({ data }) => ({ id: "membership-1", ...data, createdAt: new Date() }) },
    staffAuditLog: { create: async ({ data }) => { calls.push(data); } },
  };
  const prisma = {
    user: { findUnique: async () => target },
    staffMembership: { findUnique: async () => null },
    $transaction: async (callback) => callback(tx),
  };
  const service = new MarketplaceRolesService(prisma, {});
  const result = await service.createStaffMember("admin-1", " PERSON@EXAMPLE.COM ", "SUPPORT_AGENT");
  assert.equal(result.role, "SUPPORT_AGENT");
  assert.equal(result.user.id, "user-2");
  assert.equal(calls[0].actorId, "admin-1");
  assert.equal(calls[0].targetUserId, "user-2");
  assert.deepEqual(calls[0].metadata, { email: "person@example.com", role: "SUPPORT_AGENT" });
});

test("staff updates reject empty changes instead of writing misleading audit events", async () => {
  const service = new MarketplaceRolesService({}, {});
  await badRequest(() => service.updateStaffMember("admin-1", "user-2", {}));
});

test("staff updates cannot change the reserved Super Administrator membership", async () => {
  const service = new MarketplaceRolesService({
    staffMembership: { findUnique: async () => ({ id: "root", role: "SUPER_ADMIN", isActive: true }) },
  }, {});
  await forbidden(() => service.updateStaffMember("admin-1", "root-user", { isActive: false }), "Super Administrator");
});

test("staff updates prevent an administrator from demoting or deactivating themselves", async () => {
  const service = new MarketplaceRolesService({}, {});
  await forbidden(() => service.updateStaffMember("admin-1", "admin-1", { role: "SUPPORT_AGENT" }), "your own");
  await forbidden(() => service.updateStaffMember("admin-1", "admin-1", { isActive: false }), "your own");
});

test("staff updates audit the before and after permission state", async () => {
  const calls = [];
  const tx = {
    staffMembership: { update: async ({ data }) => ({ id: "membership-2", role: data.role ?? "SUPPORT_AGENT", isActive: data.isActive ?? true, createdAt: new Date() }) },
    staffAuditLog: { create: async ({ data }) => { calls.push(data); } },
  };
  const prisma = {
    staffMembership: { findUnique: async () => ({ id: "membership-2", role: "SUPPORT_AGENT", isActive: true }) },
    $transaction: async (callback) => callback(tx),
    user: { findUnique: async () => ({ id: "user-2", email: "person@example.com", createdAt: new Date() }) },
  };
  const service = new MarketplaceRolesService(prisma, {});
  const result = await service.updateStaffMember("admin-1", "user-2", { role: "ADMIN", isActive: false });
  assert.equal(result.role, "ADMIN");
  assert.equal(result.isActive, false);
  assert.equal(calls[0].actorId, "admin-1");
  assert.deepEqual(calls[0].metadata, {
    before: { id: "membership-2", role: "SUPPORT_AGENT", isActive: true },
    after: { role: "ADMIN", isActive: false },
  });
});
