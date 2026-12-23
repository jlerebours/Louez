import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_DELIVERY_SYNC_ATTEMPTS,
  applyStopUpdate,
  legShouldExist,
  nextRetryDate,
  planStop,
  type StoredStopState,
} from "./stop-plan";

const idle = { providerOrderId: null, providerStatus: null, payloadHash: null, nextPayloadHash: "h1", synced: false };

test("confirmed reservations send both address legs, ongoing only the return", () => {
  const confirmed = { reservationStatus: "confirmed", isTest: false };
  assert.equal(legShouldExist({ ...confirmed, leg: "outbound", method: "address" }), true);
  assert.equal(legShouldExist({ ...confirmed, leg: "return", method: "address" }), true);
  assert.equal(legShouldExist({ ...confirmed, leg: "outbound", method: "store" }), false);
  const ongoing = { reservationStatus: "ongoing", isTest: false };
  assert.equal(legShouldExist({ ...ongoing, leg: "outbound", method: "address" }), false);
  assert.equal(legShouldExist({ ...ongoing, leg: "return", method: "address" }), true);
});

test("pending, quote, cancelled, rejected, declined, completed and test reservations send nothing", () => {
  for (const reservationStatus of ["pending", "quote", "cancelled", "rejected", "declined", "completed"]) {
    assert.equal(legShouldExist({ reservationStatus, isTest: false, leg: "return", method: "address" }), false, reservationStatus);
  }
  assert.equal(legShouldExist({ reservationStatus: "confirmed", isTest: true, leg: "return", method: "address" }), false);
});

test("a new leg is created", () => {
  assert.equal(planStop({ ...idle, shouldExist: true }), "upsert");
});

test("an unchanged synced leg is not sent again", () => {
  assert.equal(
    planStop({ shouldExist: true, providerOrderId: 5, providerStatus: "assigned", payloadHash: "h1", nextPayloadHash: "h1", synced: true }),
    "noop",
  );
});

test("a changed synced leg is updated, a not-yet-synced one is retried", () => {
  assert.equal(
    planStop({ shouldExist: true, providerOrderId: 5, providerStatus: "assigned", payloadHash: "h0", nextPayloadHash: "h1", synced: true }),
    "upsert",
  );
  assert.equal(
    planStop({ shouldExist: true, providerOrderId: 5, providerStatus: null, payloadHash: "h1", nextPayloadHash: "h1", synced: false }),
    "upsert",
  );
});

test("a delivered or failed leg is never edited again", () => {
  for (const providerStatus of ["delivered", "failed"]) {
    assert.equal(
      planStop({ shouldExist: true, providerOrderId: 5, providerStatus, payloadHash: "h0", nextPayloadHash: "h1", synced: true }),
      "noop",
    );
  }
});

test("an order not yet picked up is deleted when the leg goes away", () => {
  for (const providerStatus of [null, "inserted", "assigned", "started"]) {
    assert.equal(planStop({ ...idle, shouldExist: false, providerOrderId: 5, providerStatus }), "delete", String(providerStatus));
  }
});

test("an order the driver already holds raises an alert instead of a delete", () => {
  for (const providerStatus of ["picked_up", "on_the_way"]) {
    assert.equal(planStop({ ...idle, shouldExist: false, providerOrderId: 5, providerStatus }), "alert_cancel_after_pickup");
  }
});

test("nothing to remove, or a finished leg: noop", () => {
  assert.equal(planStop({ ...idle, shouldExist: false }), "noop");
  assert.equal(planStop({ ...idle, shouldExist: false, providerOrderId: 5, providerStatus: "delivered" }), "noop");
  assert.equal(planStop({ ...idle, shouldExist: false, providerOrderId: 5, providerStatus: "deleted" }), "noop");
});

test("retry delay doubles from one minute and caps at one day", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  assert.equal(nextRetryDate(0, now).getTime() - now.getTime(), 60_000);
  assert.equal(nextRetryDate(3, now).getTime() - now.getTime(), 8 * 60_000);
  assert.equal(nextRetryDate(20, now).getTime() - now.getTime(), 24 * 60 * 60_000);
  assert.equal(MAX_DELIVERY_SYNC_ATTEMPTS, 8);
});

const stored: StoredStopState = {
  providerStatus: "assigned",
  providerStatusAt: new Date("2026-07-14T08:00:00Z"),
  carrierName: "Jane",
  carrierPhone: "1",
  deliveredAt: null,
  podUrls: null,
};

test("a newer event updates the stored leg", () => {
  const next = applyStopUpdate(stored, {
    status: "picked_up",
    eventAt: new Date("2026-07-14T09:00:00Z"),
    carrier: { name: "Jane", phone: "1" },
    podUrls: null,
    deliveredAt: null,
  });
  assert.equal(next?.providerStatus, "picked_up");
  assert.equal(next?.providerStatusAt?.toISOString(), "2026-07-14T09:00:00.000Z");
});

test("an older event is dropped", () => {
  assert.equal(
    applyStopUpdate(stored, { status: "started", eventAt: new Date("2026-07-14T07:00:00Z"), carrier: null, podUrls: null, deliveredAt: null }),
    null,
  );
});

test("a replayed event changes nothing", () => {
  assert.equal(
    applyStopUpdate(stored, { status: "assigned", eventAt: stored.providerStatusAt!, carrier: { name: "Jane", phone: "1" }, podUrls: null, deliveredAt: null }),
    null,
  );
});

test("delivery stores the time and proofs, later proofs are merged without duplicates", () => {
  const delivered = applyStopUpdate(stored, {
    status: "delivered",
    eventAt: new Date("2026-07-14T10:00:00Z"),
    carrier: null,
    podUrls: ["https://a/1.jpg"],
    deliveredAt: new Date("2026-07-14T10:00:00Z"),
  });
  assert.equal(delivered?.providerStatus, "delivered");
  assert.equal(delivered?.deliveredAt?.toISOString(), "2026-07-14T10:00:00.000Z");
  const withMore = applyStopUpdate(delivered!, {
    status: null,
    eventAt: new Date("2026-07-14T10:01:00Z"),
    carrier: null,
    podUrls: ["https://a/1.jpg", "https://a/2.jpg"],
    deliveredAt: null,
  });
  assert.equal(withMore?.providerStatus, "delivered");
  assert.deepEqual(withMore?.podUrls, ["https://a/1.jpg", "https://a/2.jpg"]);
});

test("an unassigned event clears the carrier and keeps the rest", () => {
  const next = applyStopUpdate(stored, {
    status: "inserted",
    eventAt: new Date("2026-07-14T09:00:00Z"),
    carrier: { name: null, phone: null },
    podUrls: null,
    deliveredAt: null,
  });
  assert.equal(next?.carrierName, null);
  assert.equal(next?.providerStatus, "inserted");
});
