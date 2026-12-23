import assert from "node:assert/strict";
import { test } from "node:test";

import {
  hashWebhookToken,
  isTerminalShipdayStatus,
  parseShipdayWebhook,
  webhookTokenMatches,
} from "./shipday-webhook";

function event(overrides: Record<string, unknown> = {}, order: Record<string, unknown> = {}) {
  return {
    timestamp: 1684644196349,
    event: "ORDER_PIKEDUP",
    order_status: "PICKED_UP",
    order: { id: 123456, order_number: "R-0042-A", ...order },
    carrier: { id: 134, name: "Jane Doe", phone: "45678432" },
    ...overrides,
  };
}

test("maps a pickup event to a leg update", () => {
  const update = parseShipdayWebhook(event());
  assert.ok(update);
  assert.equal(update.reservationNumber, "R-0042");
  assert.equal(update.leg, "outbound");
  assert.equal(update.status, "picked_up");
  assert.equal(update.providerOrderId, 123456);
  assert.deepEqual(update.carrier, { name: "Jane Doe", phone: "45678432" });
  assert.equal(update.eventAt.getTime(), 1684644196349);
});

test("completed carries the delivery time and only https proofs", () => {
  const update = parseShipdayWebhook(
    event(
      { event: "ORDER_COMPLETED" },
      { order_number: "R-0042-R", delivery_time: 1684644196000, podUrls: ["https://s3.example/a.jpg", "javascript:alert(1)", "http://x/y"] },
    ),
  );
  assert.ok(update);
  assert.equal(update.leg, "return");
  assert.equal(update.status, "delivered");
  assert.equal(update.deliveredAt?.getTime(), 1684644196000);
  assert.deepEqual(update.podUrls, ["https://s3.example/a.jpg"]);
});

test("a proof upload moves no status", () => {
  const update = parseShipdayWebhook(event({ event: "ORDER_POD_UPLOAD" }, { podUrls: ["https://s3.example/a.jpg"] }));
  assert.ok(update);
  assert.equal(update.status, null);
  assert.deepEqual(update.podUrls, ["https://s3.example/a.jpg"]);
});

test("an unassigned event clears the carrier", () => {
  const update = parseShipdayWebhook(event({ event: "ORDER_UNASSIGNED" }));
  assert.ok(update);
  assert.equal(update.status, "inserted");
  assert.deepEqual(update.carrier, { name: null, phone: null });
});

test("an unknown event keeps the status", () => {
  const update = parseShipdayWebhook(event({ event: "ORDER_SOMETHING_NEW" }));
  assert.ok(update);
  assert.equal(update.status, null);
});

test("rejects payloads that are not Louez orders", () => {
  assert.equal(parseShipdayWebhook(event({}, { order_number: "808713698" })), null);
  assert.equal(parseShipdayWebhook({ event: "ORDER_COMPLETED" }), null);
  assert.equal(parseShipdayWebhook(null), null);
});

test("token compare uses the stored hash", () => {
  const hash = hashWebhookToken("s3cret-token");
  assert.equal(webhookTokenMatches("s3cret-token", hash), true);
  assert.equal(webhookTokenMatches("s3cret-tokeN", hash), false);
  assert.equal(webhookTokenMatches(null, hash), false);
  assert.equal(webhookTokenMatches("", hash), false);
});

test("delivered, failed and deleted are terminal", () => {
  for (const status of ["delivered", "failed", "deleted"]) assert.equal(isTerminalShipdayStatus(status), true);
  for (const status of ["inserted", "assigned", "picked_up", null]) assert.equal(isTerminalShipdayStatus(status), false);
});
