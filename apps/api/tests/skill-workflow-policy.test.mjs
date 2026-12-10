import test from "node:test";
import assert from "node:assert/strict";
import { skillSupportsDeliveryMode, skillTravelDistanceKm, isMatchingDrivingSubtype } from "../dist/marketplace/skill-workflow-policy.js";

test("service modes use per-skill settings and safely fall back for legacy skills", () => {
  assert.equal(skillSupportsDeliveryMode({ serviceModes: ["REMOTE"] }, ["ONSITE"], "REMOTE"), true);
  assert.equal(skillSupportsDeliveryMode({ serviceModes: ["REMOTE"] }, ["ONSITE"], "ONSITE"), false);
  assert.equal(skillSupportsDeliveryMode({}, ["ONSITE", "EITHER"], "REMOTE"), true);
});

test("travel distance uses a valid per-skill limit and safely falls back for legacy skills", () => {
  assert.equal(skillTravelDistanceKm({ maxTravelDistanceKm: 12 }, 25), 12);
  assert.equal(skillTravelDistanceKm({ maxTravelDistanceKm: 0 }, 25), 25);
  assert.equal(skillTravelDistanceKm({}, 25), 25);
});

test("Driving requests only match the same declared subtype", () => {
  assert.equal(isMatchingDrivingSubtype("Driving", "PASSENGER_E_HAILING", { drivingServiceType: "PASSENGER_E_HAILING" }), true);
  assert.equal(isMatchingDrivingSubtype("Driving", "DELIVERY", { drivingServiceType: "OTHER" }), false);
  assert.equal(isMatchingDrivingSubtype("Driving", "OTHER", { drivingServiceType: "DELIVERY" }), false);
  assert.equal(isMatchingDrivingSubtype("Driving", null, {}), true);
  assert.equal(isMatchingDrivingSubtype("Plumbing", null, {}), true);
});
