import assert from "node:assert/strict";
import { test } from "node:test";

import { buildLegOrder, buildStopInput, type DeliveryConfig, type DeliveryReservation } from "./stop-input";

const config: DeliveryConfig = {
  windowMinutes: 45,
  contactPhone: null,
  appUrl: "https://app.example",
  sourceLabel: "Louez",
};

const reservation: DeliveryReservation = {
  number: "R-0042",
  status: "confirmed",
  isTest: false,
  startDate: new Date("2026-07-14T08:30:00Z"),
  endDate: new Date("2026-07-20T16:00:00Z"),
  customerNotes: "  Code 1234  ",
  outboundMethod: "address",
  returnMethod: "address",
  deliveryAddress: "1 rue de Rouen",
  deliveryCity: "Rouen",
  deliveryPostalCode: "76000",
  deliveryCountry: "FR",
  deliveryLatitude: "49.4400000",
  deliveryLongitude: "1.0900000",
  returnAddress: "9 rue du Retour",
  returnCity: "Rouen",
  returnPostalCode: "76100",
  returnCountry: "FR",
  returnLatitude: null,
  returnLongitude: null,
  pickupLocationSnapshot: null,
  returnLocationSnapshot: null,
  customer: { firstName: "Ada", lastName: "Lovelace", phone: "+33612345678" },
  store: { name: "Locanco", phone: "+33235000000", address: "5 quai du Havre, 76600 Le Havre", latitude: "49.49", longitude: "0.10" },
  items: [
    { quantity: 1, productSnapshot: { name: "Clim 12000" }, product: { name: "x" }, assignedUnits: [{ identifierSnapshot: "CL-7" }] },
    { quantity: 2, productSnapshot: null, product: { name: "Tuyau" }, assignedUnits: [] },
  ],
};

test("outbound leg is timed on the start date and uses the delivery address", () => {
  const order = buildLegOrder(reservation, "outbound", config, "res1");
  assert.equal(order.orderNumber, "R-0042-A");
  assert.equal(order.customerAddress, "1 rue de Rouen, 76000 Rouen, FR");
  assert.equal(order.expectedDeliveryDate, "2026-07-14");
  assert.equal(order.expectedDeliveryTime, "08:30:00");
  assert.equal(order.deliveryWindowInMinutes, 45);
  assert.equal(order.deliveryLatitude, 49.44);
  assert.equal(order.restaurantAddress, "5 quai du Havre, 76600 Le Havre");
  assert.equal(order.orderItem[0].detail, "N° de série : CL-7");
  assert.equal(order.orderItem[1].name, "Tuyau");
  assert.match(order.deliveryInstruction ?? "", /Code 1234/);
  assert.match(order.deliveryInstruction ?? "", /https:\/\/app\.example\/dashboard\/reservations\/res1/);
});

test("return leg is timed on the end date and uses the return address", () => {
  const order = buildLegOrder(reservation, "return", config, "res1");
  assert.equal(order.orderNumber, "R-0042-R");
  assert.equal(order.restaurantAddress, "9 rue du Retour, 76100 Rouen, FR");
  assert.equal(order.expectedDeliveryDate, "2026-07-20");
  assert.equal(order.pickupLatitude, undefined);
  assert.equal(order.deliveryLatitude, 49.49);
});

test("a store location snapshot replaces the store address, the store phone stays", () => {
  const input = buildStopInput(
    {
      ...reservation,
      pickupLocationSnapshot: { name: "Dépôt Rouen", address: "2 zone sud", city: "Rouen", postalCode: "76800", country: "FR", latitude: 49.3, longitude: 1.0 },
    },
    "outbound",
    config,
    "res1",
  );
  assert.equal(input.storePlace.name, "Dépôt Rouen");
  assert.equal(input.storePlace.address, "2 zone sud, 76800 Rouen, FR");
  assert.equal(input.storePlace.latitude, 49.3);
  assert.equal(input.storePlace.phone, "+33235000000");
});

test("the return leg falls back to the pickup location when no return snapshot exists", () => {
  const input = buildStopInput(
    { ...reservation, pickupLocationSnapshot: { name: "Dépôt Rouen", address: "2 zone sud", city: null, postalCode: null, country: null } },
    "return",
    config,
    "res1",
  );
  assert.equal(input.storePlace.name, "Dépôt Rouen");
});
