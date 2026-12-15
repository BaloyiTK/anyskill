import test from "node:test";
import assert from "node:assert/strict";
import { MarketplaceRolesService } from "../dist/marketplace/marketplace-roles.service.js";

test("activating Seeker preserves Provider mode for an already-active dual-role account", async () => {
  let saved;
  const prisma = {
    user: {
      findUniqueOrThrow: async () => ({
        seekerRoleStatus: "NOT_REQUESTED",
        providerRoleStatus: "ACTIVE",
        activeMarketplaceMode: "PROVIDER",
      }),
      update: async ({ data }) => { saved = data; },
    },
    providerRoleApplication: { findUnique: async () => null },
  };
  const service = new MarketplaceRolesService(prisma, {});
  await service.activateSeeker("user-1");
  assert.equal(saved.seekerRoleStatus, "ACTIVE");
  assert.equal(saved.activeMarketplaceMode, "PROVIDER");
});

test("activating Seeker selects Seeker only when Provider was not the selected active mode", async () => {
  let saved;
  const prisma = {
    user: {
      findUniqueOrThrow: async () => ({
        seekerRoleStatus: "NOT_REQUESTED",
        providerRoleStatus: "ACTIVE",
        activeMarketplaceMode: "SEEKER",
      }),
      update: async ({ data }) => { saved = data; },
    },
    providerRoleApplication: { findUnique: async () => null },
  };
  const service = new MarketplaceRolesService(prisma, {});
  await service.activateSeeker("user-1");
  assert.equal(saved.activeMarketplaceMode, "SEEKER");
});


test("rejecting identity verification takes Provider offline and clears live location", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => [],
    identityVerificationCase: { updateMany: async () => ({ count: 1 }) },
    onboardingDraft: { findUnique: async () => ({ profile: { marketplaceRoles: ["PROVIDER"] } }) },
    providerSkill: { findMany: async () => [{ category: "Plumber", isPaused: false }] },
    user: {
      findUniqueOrThrow: async () => ({ initialMode: "PROVIDER", onboardingApprovedAt: null, providerRoleStatus: "ACTIVE", seekerRoleStatus: "ACTIVE", activeMarketplaceMode: "PROVIDER" }),
      update: async ({ data }) => { calls.push(["user", data]); },
    },
    providerProfile: { updateMany: async (args) => { calls.push(["profile", args]); return { count: 1 }; } },
    staffAuditLog: { create: async () => undefined },
    appNotification: { create: async () => undefined },
  };
  const prisma = {
    identityVerificationCase: { findUnique: async () => ({ id: "case-1", userId: "provider-1", status: "SUBMITTED" }) },
    $transaction: async (callback) => callback(tx),
  };
  const service = new MarketplaceRolesService(prisma, {});
  const result = await service.decideIdentityVerification("reviewer-1", "case-1", "REJECTED", "Document is not valid");
  assert.equal(result.status, "REJECTED");
  const profile = calls.find(([name]) => name === "profile")[1];
  assert.equal(profile.data.isAvailable, false);
  assert.equal(profile.data.liveLatitude, null);
  assert.equal(profile.data.liveLongitude, null);
  assert.equal(profile.data.liveLocationUpdatedAt, null);
  assert.equal(calls.find(([name]) => name === "user")[1].providerRoleStatus, "PENDING");
});

test("rejecting the last active skill takes Provider offline and clears live location", async () => {
  const calls = [];
  const tx = {
    providerSkill: {
      updateMany: async () => ({ count: 1 }),
      findMany: async () => [{ category: "Plumber", isPaused: true }],
    },
    onboardingDraft: { findUnique: async () => null },
    providerProfile: { updateMany: async (args) => { calls.push(["profile", args]); return { count: 1 }; } },
    user: { update: async ({ data }) => { calls.push(["user", data]); } },
    staffAuditLog: { create: async () => undefined },
    appNotification: { create: async () => undefined },
  };
  const prisma = {
    providerSkill: {
      findUnique: async () => ({
        id: "skill-1", userId: "provider-1", category: "Plumber", status: "PENDING",
        user: { identityVerification: "VERIFIED", initialMode: "PROVIDER", onboardingApprovedAt: null, providerRoleStatus: "ACTIVE", seekerRoleStatus: "ACTIVE", activeMarketplaceMode: "PROVIDER" },
      }),
    },
    $transaction: async (callback) => callback(tx),
  };
  const service = new MarketplaceRolesService(prisma, {});
  await service.decideSkill("reviewer-1", "skill-1", "REJECTED", "Qualification could not be verified");
  const profile = calls.find(([name]) => name === "profile")[1];
  assert.equal(profile.data.isAvailable, false);
  assert.equal(profile.data.liveLatitude, null);
  assert.equal(profile.data.liveLongitude, null);
  assert.equal(calls.find(([name]) => name === "user")[1].providerRoleStatus, "PENDING");
  assert.equal(calls.find(([name]) => name === "user")[1].activeMarketplaceMode, "SEEKER");
});

test("approving identity completes onboarding for a Seeker without submitting skills", async () => {
  let saved;
  const tx = {
    $queryRaw: async () => [],
    identityVerificationCase: { updateMany: async () => ({ count: 1 }) },
    providerSkill: { findMany: async () => [] },
    onboardingDraft: { findUnique: async () => ({ profile: { marketplaceRoles: ["SEEKER"] } }) },
    user: {
      findUniqueOrThrow: async () => ({
        initialMode: "SEEKER", onboardingApprovedAt: null,
        providerRoleStatus: "NOT_REQUESTED", seekerRoleStatus: "ACTIVE", activeMarketplaceMode: "SEEKER",
      }),
      update: async ({ data }) => { saved = data; },
    },
    providerProfile: { updateMany: async () => ({ count: 0 }) },
    staffAuditLog: { create: async () => undefined },
    appNotification: { create: async () => undefined },
  };
  const prisma = {
    identityVerificationCase: { findUnique: async () => ({ id: "case-1", userId: "seeker-1", status: "SUBMITTED" }) },
    $transaction: async (callback) => callback(tx),
  };
  const service = new MarketplaceRolesService(prisma, {});
  await service.decideIdentityVerification("reviewer-1", "case-1", "APPROVED", "");
  assert.ok(saved.onboardingApprovedAt instanceof Date);
  assert.equal(saved.identityVerification, "VERIFIED");
  assert.equal(saved.providerRoleStatus, "NOT_REQUESTED");
  assert.equal(saved.seekerRoleStatus, "ACTIVE");
});

test("Provider registration remains the default mode after identity approval for a dual-role account", async () => {
  let saved;
  const tx = {
    $queryRaw: async () => [],
    identityVerificationCase: { updateMany: async () => ({ count: 1 }) },
    providerSkill: { findMany: async () => [{ category: "Plumber", isPaused: false }] },
    onboardingDraft: { findUnique: async () => ({ profile: { marketplaceRoles: ["PROVIDER", "SEEKER"] } }) },
    user: {
      findUniqueOrThrow: async () => ({
        initialMode: "PROVIDER", onboardingApprovedAt: null,
        providerRoleStatus: "PENDING", seekerRoleStatus: "ACTIVE", activeMarketplaceMode: null,
      }),
      update: async ({ data }) => { saved = data; },
    },
    providerProfile: { upsert: async () => undefined, updateMany: async () => ({ count: 0 }) },
    staffAuditLog: { create: async () => undefined },
    appNotification: { create: async () => undefined },
  };
  const prisma = {
    identityVerificationCase: { findUnique: async () => ({ id: "case-provider", userId: "provider-1", status: "SUBMITTED" }) },
    $transaction: async (callback) => callback(tx),
  };
  const service = new MarketplaceRolesService(prisma, {});
  await service.decideIdentityVerification("reviewer-1", "case-provider", "APPROVED", "");
  assert.equal(saved.providerRoleStatus, "ACTIVE");
  assert.equal(saved.seekerRoleStatus, "ACTIVE");
  assert.equal(saved.activeMarketplaceMode, "PROVIDER");
});

