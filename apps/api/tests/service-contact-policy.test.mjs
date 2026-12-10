import test from "node:test";
import assert from "node:assert/strict";
import { serviceContactPhone } from "../dist/marketplace/service-contact-policy.js";

test("contact phone is available while a service is active", () => {
  for (const status of ["ASSESSMENT_PENDING", "ESTIMATE_SUBMITTED", "ESTIMATE_APPROVED", "IN_PROGRESS", "COMPLETION_PENDING", "DISPUTED"]) {
    assert.equal(serviceContactPhone(status, "+27 82 123 4567"), "+27 82 123 4567", status);
  }
});

test("contact phone is hidden after completion or cancellation", () => {
  assert.equal(serviceContactPhone("COMPLETED", "+27 82 123 4567"), null);
  assert.equal(serviceContactPhone("CANCELLED", "+27 82 123 4567"), null);
});

test("missing or blank contact details remain unavailable", () => {
  assert.equal(serviceContactPhone("IN_PROGRESS", null), null);
  assert.equal(serviceContactPhone("IN_PROGRESS", "  "), null);
});
