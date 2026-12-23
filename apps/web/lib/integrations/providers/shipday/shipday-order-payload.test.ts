import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ShipdayPayloadError,
  buildShipdayOrder,
  parseShipdayOrderNumber,
  shipdayOrderNumber,
  shipdayTimes,
  type ShipdayStopInput,
} from "./shipday-order-payload";

const base: ShipdayStopInput = {
  leg: "outbound",
  reservationNumber: "R-0042",
  reservationUrl: "https://app.example/dashboard/reservations/abc",
  at: new Date("2026-07-14T08:30:00.000Z"),
  windowMinutes: 60,
  customer: { firstName: "Ada", lastName: "Lovelace", phone: "+33612345678" },
  customerPlace: { address: "1 rue de Rouen, 76000 Rouen, FR", latitude: 49.44, longitude: 1.09 },
  storePlace: {
    name: "Locanco Clim",
    address: "5 quai du Havre, 76600 Le Havre, FR",
    phone: "+33235000000",
    latitude: 49.49,
    longitude: 0.1,
  },
  fallbackStorePhone: null,
  customerNotes: "3e étage sans ascenseur",
  items: [{ name: "Clim mobile 12000 BTU", quantity: 1, serials: ["CL-007"] }],
  sourceLabel: "Louez",
};

test("order numbers round-trip per leg", () => {
  assert.equal(shipdayOrderNumber("R-0042", "outbound"), "R-0042-A");
  assert.equal(shipdayOrderNumber("R-0042", "return"), "R-0042-R");
  assert.deepEqual(parseShipdayOrderNumber("R-0042-R"), { reservationNumber: "R-0042", leg: "return" });
  assert.equal(parseShipdayOrderNumber("R-0042"), null);
});

test("outbound leg: store is the pickup, customer is the drop-off", () => {
  const order = buildShipdayOrder(base);
  assert.equal(order.orderNumber, "R-0042-A");
  assert.equal(order.restaurantName, "Locanco Clim");
  assert.equal(order.restaurantAddress, "5 quai du Havre, 76600 Le Havre, FR");
  assert.equal(order.customerName, "Ada Lovelace");
  assert.equal(order.customerPhoneNumber, "+33612345678");
  assert.equal(order.pickupLatitude, 49.49);
  assert.equal(order.deliveryLatitude, 49.44);
  assert.equal(order.paymentMethod, "credit_card");
  assert.equal(order.totalOrderCost, 0);
});

test("return leg: customer is the pickup contact, store is the drop-off", () => {
  const order = buildShipdayOrder({ ...base, leg: "return" });
  assert.equal(order.orderNumber, "R-0042-R");
  assert.equal(order.restaurantName, "Reprise chez Ada Lovelace");
  assert.equal(order.restaurantAddress, "1 rue de Rouen, 76000 Rouen, FR");
  assert.equal(order.restaurantPhoneNumber, "+33612345678");
  assert.equal(order.customerName, "Locanco Clim");
  assert.equal(order.customerPhoneNumber, "+33235000000");
  assert.equal(order.pickupLatitude, 49.44);
  assert.equal(order.deliveryLatitude, 49.49);
});

test("never sends the customer e-mail or any amount", () => {
  const order = buildShipdayOrder(base) as unknown as Record<string, unknown>;
  assert.equal("customerEmail" in order, false);
  assert.equal(order.tips, undefined);
  assert.equal(order.deliveryFee, undefined);
});

test("times are UTC and pickup stays on the delivery day", () => {
  assert.deepEqual(shipdayTimes(new Date("2026-07-14T08:30:00Z"), 60), {
    date: "2026-07-14",
    pickup: "07:30:00",
    delivery: "08:30:00",
  });
  assert.deepEqual(shipdayTimes(new Date("2026-07-14T00:20:00Z"), 60), {
    date: "2026-07-14",
    pickup: "00:20:00",
    delivery: "00:20:00",
  });
});

test("item detail carries the serial and the QR link when known", () => {
  const order = buildShipdayOrder({
    ...base,
    items: [
      { name: "Clim", quantity: 2, serials: ["A1", "A2"], qrUrl: "https://app.example/m/xyz" },
      { name: "Tuyau", quantity: 1, serials: [] },
    ],
  });
  assert.equal(order.orderItem[0].detail, "N° de série : A1, A2 | QR : https://app.example/m/xyz");
  assert.equal(order.orderItem[0].quantity, 2);
  assert.equal(order.orderItem[1].detail, undefined);
});

test("delivery instruction holds the notes and the reservation link", () => {
  const order = buildShipdayOrder(base);
  assert.match(order.deliveryInstruction ?? "", /3e étage sans ascenseur/);
  assert.match(order.deliveryInstruction ?? "", /dashboard\/reservations\/abc/);
});

test("missing coordinates are omitted, not zeroed", () => {
  const order = buildShipdayOrder({
    ...base,
    customerPlace: { address: "1 rue de Rouen", latitude: null, longitude: null },
  });
  assert.equal(order.deliveryLatitude, undefined);
  assert.equal(order.deliveryLongitude, undefined);
});

test("missing customer phone blocks the order with a typed error", () => {
  assert.throws(
    () => buildShipdayOrder({ ...base, customer: { ...base.customer, phone: "  " } }),
    (error) => error instanceof ShipdayPayloadError && error.code === "customer_phone_missing",
  );
});

test("store phone falls back to the configured contact, then blocks", () => {
  const noPhone = { ...base, storePlace: { ...base.storePlace, phone: null } };
  assert.equal(buildShipdayOrder({ ...noPhone, fallbackStorePhone: "+33100000000" }).restaurantPhoneNumber, "+33100000000");
  assert.throws(
    () => buildShipdayOrder(noPhone),
    (error) => error instanceof ShipdayPayloadError && error.code === "store_contact_missing",
  );
});

test("missing customer address blocks the order", () => {
  assert.throws(
    () => buildShipdayOrder({ ...base, customerPlace: { address: null, latitude: null, longitude: null } }),
    (error) => error instanceof ShipdayPayloadError && error.code === "address_missing",
  );
});
