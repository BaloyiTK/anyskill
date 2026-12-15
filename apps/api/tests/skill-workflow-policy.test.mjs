import test from "node:test";
import assert from "node:assert/strict";
import { skillSupportsDeliveryMode, skillTravelDistanceKm, isMatchingDrivingSubtype } from "../dist/marketplace/skill-workflow-policy.js";
import { getMissingRequiredDrivingEvidence, getRequiredDrivingEvidence } from "../dist/marketplace/skill-regulatory-requirements.js";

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

test("Passenger e-hailing approval accepts all required evidence without an optional Medical Certificate", () => {
  const qualifications = [
    { name: "Driver's Licence", attachmentUrl: "driver-asset" },
    { name: "Professional Driving Permit (PrDP)", attachmentUrl: "prdp-asset" },
    { name: "Valid operating licence for this vehicle", attachmentUrl: "operating-asset" },
    { name: "Vehicle licence disc", attachmentUrl: "disc-asset" },
  ];
  assert.deepEqual(getMissingRequiredDrivingEvidence(qualifications, "PASSENGER_E_HAILING"), []);
  assert.equal(getRequiredDrivingEvidence(qualifications, "PASSENGER_E_HAILING").length, 4);
});

test("Passenger e-hailing approval identifies each missing mandatory document", () => {
  const qualifications = [
    { name: "Drivers Licence", attachmentUrl: "driver-asset" },
    { name: "PrDP", attachmentUrl: "prdp-asset" },
    { name: "Vehicle licence disc", attachmentUrl: "disc-asset" },
  ];
  assert.deepEqual(
    getMissingRequiredDrivingEvidence(qualifications, "PASSENGER_E_HAILING"),
    ["Vehicle operating licence"],
  );
});

test("a listed required Driving document with no attachment remains missing", () => {
  const qualifications = [
    { name: "Driver's Licence", attachmentUrl: "driver-asset" },
    { name: "Professional Driving Permit (PrDP)", attachmentUrl: " " },
    { name: "Vehicle operating licence", attachmentUrl: "operating-asset" },
    { name: "Vehicle licence disc", attachmentUrl: "disc-asset" },
  ];
  assert.deepEqual(
    getMissingRequiredDrivingEvidence(qualifications, "PASSENGER_E_HAILING"),
    ["Professional Driving Permit (PrDP)"],
  );
});

test("Driving name matching is case and punctuation insensitive", () => {
  const qualifications = [
    { name: "DRIVER'S LICENCE", attachmentUrl: "driver-asset" },
    { name: "Professional Driving Permit - PrDP", attachmentUrl: "prdp-asset" },
    { name: "Vehicle Operating License", attachmentUrl: "operating-asset" },
    { name: "Vehicle License Disc", attachmentUrl: "disc-asset" },
  ];
  assert.deepEqual(getMissingRequiredDrivingEvidence(qualifications, "PASSENGER_E_HAILING"), []);
});

test("non-passenger Driving requires a Driver's Licence and PrDP but not passenger vehicle permits", () => {
  const qualifications = [
    { name: "Driving licence", attachmentUrl: "driver-asset" },
    { name: "PrDP", attachmentUrl: "prdp-asset" },
    { name: "Medical Certificate", attachmentUrl: "" },
  ];
  assert.deepEqual(getMissingRequiredDrivingEvidence(qualifications, "DELIVERY"), []);
  assert.deepEqual(getMissingRequiredDrivingEvidence(qualifications, "OTHER"), []);
});
