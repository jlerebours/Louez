import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeliveryPostalZone } from "@louez/types";

import {
  calculateZoneDeliveryFee,
  checkDeliveryPostalCode,
  findDuplicatedPostalCodeEntries,
  findPostalZone,
  normalizePostalCode,
  normalizePostalCodeEntry,
  parsePostalCodeEntries,
} from "./delivery-zones";

const zones: DeliveryPostalZone[] = [
  { id: "a", name: "Rouen", postalCodes: ["76000", "76100"], fee: 15 },
  { id: "b", name: "Seine-Maritime", postalCodes: ["76*"], fee: 30 },
  { id: "c", name: "Eure", postalCodes: ["27*", "75 001"], fee: 40 },
];

test("postal codes compare without spaces, hyphens or case", () => {
  assert.equal(normalizePostalCode(" 76 000 "), "76000");
  assert.equal(normalizePostalCode("sw1a-1aa"), "SW1A1AA");
  assert.equal(normalizePostalCode(null), "");
});

test("an entry is an exact code or a prefix ending in *, nothing else", () => {
  assert.equal(normalizePostalCodeEntry("76*"), "76*");
  assert.equal(normalizePostalCodeEntry("75 001"), "75001");
  assert.equal(normalizePostalCodeEntry("*"), null);
  assert.equal(normalizePostalCodeEntry(""), null);
  assert.equal(normalizePostalCodeEntry("76*0"), null);
  assert.equal(normalizePostalCodeEntry("76;DROP"), null);
});

test("the most specific entry wins whatever the zones' order", () => {
  assert.equal(findPostalZone("76000", zones)?.zone.id, "a");
  assert.equal(findPostalZone("76000", [...zones].reverse())?.zone.id, "a");
  assert.equal(findPostalZone("76600", zones)?.zone.id, "b");
  assert.equal(findPostalZone("27000", zones)?.zone.id, "c");
  assert.equal(findPostalZone("75001", zones)?.zone.id, "c");
});

test("a closed zone is ignored, its codes fall back to a wider open entry", () => {
  const closed = zones.map((zone) => (zone.id === "a" ? { ...zone, enabled: false } : zone));
  assert.equal(findPostalZone("76000", closed)?.zone.id, "b");
  const allClosed = zones.map((zone) => ({ ...zone, enabled: false }));
  assert.equal(findPostalZone("76000", allClosed), null);
  assert.equal(calculateZoneDeliveryFee(["76000"], { postalZones: closed }), 30);
  assert.equal(
    findDuplicatedPostalCodeEntries([
      { postalCodes: ["76000"], enabled: false } as DeliveryPostalZone,
      { postalCodes: ["76000"] },
    ]).length,
    1,
  );
});

test("a code outside every zone, or an empty one, matches nothing", () => {
  assert.equal(findPostalZone("14000", zones), null);
  assert.equal(findPostalZone("", zones), null);
  assert.equal(findPostalZone("76000", undefined), null);
});

test("an exact code beats a prefix of the same length", () => {
  const tied: DeliveryPostalZone[] = [
    { id: "p", name: "p", postalCodes: ["7600*"], fee: 1 },
    { id: "e", name: "e", postalCodes: ["76000"], fee: 2 },
  ];
  assert.equal(findPostalZone("76000", tied)?.zone.id, "e");
});

test("checking a postal code says why it is refused", () => {
  assert.deepEqual(checkDeliveryPostalCode("", zones), {
    valid: false,
    errorKey: "errors.deliveryPostalCodeUnknown",
  });
  assert.deepEqual(checkDeliveryPostalCode("14 000", zones), {
    valid: false,
    errorKey: "errors.deliveryZoneNotServed",
    errorParams: { postalCode: "14000" },
  });
  const ok = checkDeliveryPostalCode("76 000", zones);
  assert.equal(ok.valid && ok.zone.id, "a");
});

test("one forfait per booking: the dearer zone when the legs differ", () => {
  assert.equal(calculateZoneDeliveryFee(["76000", "76000"], { postalZones: zones }), 15);
  assert.equal(calculateZoneDeliveryFee(["76000", null], { postalZones: zones }), 15);
  assert.equal(calculateZoneDeliveryFee([null, "76000"], { postalZones: zones }), 15);
  assert.equal(calculateZoneDeliveryFee(["76000", "27000"], { postalZones: zones }), 40);
  assert.equal(calculateZoneDeliveryFee([null, null], { postalZones: zones }), 0);
});

test("duplicated entries are found across and within zones", () => {
  assert.deepEqual(findDuplicatedPostalCodeEntries(zones), []);
  assert.deepEqual(
    findDuplicatedPostalCodeEntries([
      { postalCodes: ["76000", "76 000"] },
      { postalCodes: ["76*", "76000"] },
    ]).sort(),
    ["76000"],
  );
});

test("a zone's codes typed in one box are split and normalised", () => {
  assert.deepEqual(parsePostalCodeEntries("76000, 76 100;27*\n75 001"), {
    entries: ["76000", "76100", "27*", "75001"],
    invalid: [],
  });
  assert.deepEqual(parsePostalCodeEntries("76000 76100 92* 93*").entries, [
    "76000",
    "76100",
    "92*",
    "93*",
  ]);
  assert.deepEqual(parsePostalCodeEntries("SW1A 1AA").entries, ["SW1A1AA"]);
  assert.deepEqual(parsePostalCodeEntries(" , \n ").entries, []);
});

test("repeats are dropped and what is not a code is reported", () => {
  assert.deepEqual(parsePostalCodeEntries("76000, 76-000, *, 76*0, abc!"), {
    entries: ["76000"],
    invalid: ["*", "76*0", "abc!"],
  });
});
