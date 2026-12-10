import test from "node:test";
import assert from "node:assert/strict";
import { shouldPreserveCompletedJourney } from "../apps/mobile/src/seeker-journey-lifecycle.mjs";

const completedJourney = { requestId: "old-trip", engagementStatus: "COMPLETED" };
const oldTrip = {
  id: "old-trip",
  createdAt: "2026-12-01T10:00:00.000Z",
  status: "COMPLETED",
  jobEngagement: { status: "COMPLETED", review: null },
};

test("keeps the immediate completed journey while it is the latest request and still unrated", () => {
  assert.equal(shouldPreserveCompletedJourney(completedJourney, [oldTrip]), true);
});

test("a newer open request supersedes an older completed trip", () => {
  const newer = { id: "new-request", createdAt: "2026-12-10T10:00:00.000Z", status: "OPEN", jobEngagement: null };
  assert.equal(shouldPreserveCompletedJourney(completedJourney, [newer, oldTrip]), false);
});

test("a newer cancelled request still prevents an old trip from becoming the current journey", () => {
  const newer = { id: "new-request", createdAt: "2026-12-10T10:00:00.000Z", status: "CANCELLED", jobEngagement: null };
  assert.equal(shouldPreserveCompletedJourney(completedJourney, [newer, oldTrip]), false);
});

test("same-timestamp requests use the API's newest-first ordering", () => {
  const newer = { id: "new-request", createdAt: oldTrip.createdAt, status: "OPEN", jobEngagement: null };
  assert.equal(shouldPreserveCompletedJourney(completedJourney, [newer, oldTrip]), false);
});

test("an explicitly opened completed history item remains readable when no newer request exists", () => {
  const ratedTrip = { ...oldTrip, jobEngagement: { status: "COMPLETED", review: { id: "review-1" } } };
  assert.equal(shouldPreserveCompletedJourney(completedJourney, [ratedTrip], "old-trip"), true);
});

test("an explicitly opened old history item never overrides a newer request", () => {
  const newer = { id: "new-request", createdAt: "2026-12-10T10:00:00.000Z", status: "OPEN", jobEngagement: null };
  assert.equal(shouldPreserveCompletedJourney(completedJourney, [newer, oldTrip], "old-trip"), false);
});

test("does not keep a rated completed journey through automatic restoration", () => {
  const ratedTrip = { ...oldTrip, jobEngagement: { status: "COMPLETED", review: { id: "review-1" } } };
  assert.equal(shouldPreserveCompletedJourney(completedJourney, [ratedTrip]), false);
});

test("does not keep a journey that is missing or no longer completed", () => {
  assert.equal(shouldPreserveCompletedJourney(completedJourney, []), false);
  assert.equal(shouldPreserveCompletedJourney({ ...completedJourney, engagementStatus: "IN_PROGRESS" }, [oldTrip]), false);
});
