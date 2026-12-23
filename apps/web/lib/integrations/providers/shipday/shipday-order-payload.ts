import type { ShipdayOrderInput } from "./shipday-client";

export type ShipdayLeg = "outbound" | "return";

export class ShipdayPayloadError extends Error {
  constructor(
    readonly code: "customer_phone_missing" | "address_missing" | "store_contact_missing",
    message: string,
  ) {
    super(message);
    this.name = "ShipdayPayloadError";
  }
}

export interface ShipdayPlace {
  name: string;
  address: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface ShipdayStopInput {
  leg: ShipdayLeg;
  reservationNumber: string;
  reservationUrl: string;
  /** Leg moment: `startDate` for the outbound leg, `endDate` for the return leg. */
  at: Date;
  windowMinutes: number;
  customer: { firstName: string; lastName: string; phone: string | null };
  /** Where the customer receives or gives back the machine. */
  customerPlace: { address: string | null; latitude: number | null; longitude: number | null };
  /** The store or location the machine leaves from or comes back to. */
  storePlace: ShipdayPlace;
  /** Fallback contact for the store side when the store has no phone. */
  fallbackStorePhone: string | null;
  customerNotes: string | null;
  items: Array<{ name: string; quantity: number; serials: string[]; qrUrl?: string | null }>;
  sourceLabel: string;
}

const LEG_SUFFIX: Record<ShipdayLeg, string> = { outbound: "A", return: "R" };

export function shipdayOrderNumber(reservationNumber: string, leg: ShipdayLeg): string {
  return `${reservationNumber}-${LEG_SUFFIX[leg]}`;
}

export function parseShipdayOrderNumber(
  orderNumber: string,
): { reservationNumber: string; leg: ShipdayLeg } | null {
  const match = /^(.+)-([AR])$/.exec(orderNumber);
  if (!match) return null;
  return { reservationNumber: match[1], leg: match[2] === "A" ? "outbound" : "return" };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function utcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function utcTime(date: Date): string {
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/** Shipday wants UTC date and times. Pickup is `windowMinutes` before delivery, never on another day. */
export function shipdayTimes(
  deliveryAt: Date,
  windowMinutes: number,
): { date: string; pickup: string; delivery: string } {
  const pickupAt = new Date(deliveryAt.getTime() - windowMinutes * 60_000);
  const samePickupDay = utcDate(pickupAt) === utcDate(deliveryAt);
  return {
    date: utcDate(deliveryAt),
    pickup: utcTime(samePickupDay ? pickupAt : deliveryAt),
    delivery: utcTime(deliveryAt),
  };
}

function itemDetail(item: ShipdayStopInput["items"][number]): string | undefined {
  const parts = [
    item.serials.length > 0 ? `N° de série : ${item.serials.join(", ")}` : null,
    item.qrUrl ? `QR : ${item.qrUrl}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" | ") : undefined;
}

function coordinate(value: number | null): number | undefined {
  return value !== null && Number.isFinite(value) ? value : undefined;
}

/**
 * One Shipday order per leg. Shipday models a restaurant delivery, so the pickup
 * point is sent as `restaurant*` and the drop-off as `customer*`:
 * - outbound: store -> customer;
 * - return: customer -> store (the customer is then the pickup contact).
 * The customer e-mail is never sent (drivers are independent contractors).
 */
export function buildShipdayOrder(input: ShipdayStopInput): ShipdayOrderInput {
  const customerName = `${input.customer.firstName} ${input.customer.lastName}`.trim();
  const customerPhone = input.customer.phone?.trim() || null;
  if (!customerPhone) {
    throw new ShipdayPayloadError("customer_phone_missing", "Customer phone is required by Shipday");
  }
  const customerAddress = input.customerPlace.address?.trim() || null;
  if (!customerAddress) {
    throw new ShipdayPayloadError("address_missing", "Customer address is missing for this leg");
  }
  const storeAddress = input.storePlace.address?.trim() || null;
  if (!storeAddress) {
    throw new ShipdayPayloadError("address_missing", "Store address is missing for this leg");
  }
  const storePhone = input.storePlace.phone?.trim() || input.fallbackStorePhone?.trim() || null;
  if (!storePhone) {
    throw new ShipdayPayloadError("store_contact_missing", "Store phone is required by Shipday");
  }

  const times = shipdayTimes(input.at, input.windowMinutes);
  const outbound = input.leg === "outbound";
  const customerPlace = input.customerPlace;
  const store = input.storePlace;

  const instruction = [
    outbound ? "Livraison" : "Reprise",
    `Réservation ${input.reservationNumber}`,
    input.customerNotes ? `Notes client : ${input.customerNotes}` : null,
    input.reservationUrl,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    orderNumber: shipdayOrderNumber(input.reservationNumber, input.leg),
    customerName: outbound ? customerName : store.name,
    customerAddress: outbound ? customerAddress : storeAddress,
    customerPhoneNumber: outbound ? customerPhone : storePhone,
    restaurantName: outbound ? store.name : `Reprise chez ${customerName}`,
    restaurantAddress: outbound ? storeAddress : customerAddress,
    restaurantPhoneNumber: outbound ? storePhone : customerPhone,
    expectedDeliveryDate: times.date,
    expectedPickupTime: times.pickup,
    expectedDeliveryTime: times.delivery,
    deliveryWindowInMinutes: Math.max(1, Math.round(input.windowMinutes)),
    pickupLatitude: coordinate(outbound ? store.latitude : customerPlace.latitude),
    pickupLongitude: coordinate(outbound ? store.longitude : customerPlace.longitude),
    deliveryLatitude: coordinate(outbound ? customerPlace.latitude : store.latitude),
    deliveryLongitude: coordinate(outbound ? customerPlace.longitude : store.longitude),
    orderItem: input.items.map((item) => ({
      name: item.name,
      unitPrice: 0,
      quantity: item.quantity,
      detail: itemDetail(item),
    })),
    pickupInstruction: outbound ? undefined : instruction,
    deliveryInstruction: instruction,
    orderSource: input.sourceLabel,
    // Fixed so a driver is never asked to collect money.
    paymentMethod: "credit_card",
    totalOrderCost: 0,
  };
}
