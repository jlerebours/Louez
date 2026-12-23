import {
  buildShipdayOrder,
  type ShipdayLeg,
  type ShipdayPlace,
  type ShipdayStopInput,
} from "@/lib/integrations/providers/shipday/shipday-order-payload";
import type { ShipdayOrderInput } from "@/lib/integrations/providers/shipday/shipday-client";

interface LocationSnapshot {
  name: string;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  country: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** The columns of a reservation the delivery connector reads. Decimals arrive as strings. */
export interface DeliveryReservation {
  number: string;
  status: string;
  isTest: boolean;
  startDate: Date;
  endDate: Date;
  customerNotes: string | null;
  outboundMethod: string | null;
  returnMethod: string | null;
  deliveryAddress: string | null;
  deliveryCity: string | null;
  deliveryPostalCode: string | null;
  deliveryCountry: string | null;
  deliveryLatitude: string | null;
  deliveryLongitude: string | null;
  returnAddress: string | null;
  returnCity: string | null;
  returnPostalCode: string | null;
  returnCountry: string | null;
  returnLatitude: string | null;
  returnLongitude: string | null;
  pickupLocationSnapshot: LocationSnapshot | null;
  returnLocationSnapshot: LocationSnapshot | null;
  customer: { firstName: string; lastName: string; phone: string | null };
  store: {
    name: string;
    phone: string | null;
    address: string | null;
    latitude: string | null;
    longitude: string | null;
  };
  items: Array<{
    quantity: number;
    productSnapshot: { name?: string | null } | null;
    product: { name: string } | null;
    assignedUnits: Array<{ identifierSnapshot: string }>;
  }>;
}

export interface DeliveryConfig {
  windowMinutes: number;
  contactPhone: string | null;
  appUrl: string;
  sourceLabel: string;
}

function num(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatAddress(parts: {
  address: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
}): string | null {
  const address = parts.address?.trim();
  if (!address) return null;
  return [address, [parts.postalCode, parts.city].filter(Boolean).join(" "), parts.country]
    .filter(Boolean)
    .join(", ");
}

function storePlace(reservation: DeliveryReservation, leg: ShipdayLeg): ShipdayPlace {
  const snapshot =
    leg === "outbound"
      ? reservation.pickupLocationSnapshot
      : (reservation.returnLocationSnapshot ?? reservation.pickupLocationSnapshot);
  const store = reservation.store;

  if (snapshot) {
    return {
      name: snapshot.name || store.name,
      address: formatAddress(snapshot) ?? store.address,
      phone: store.phone,
      latitude: snapshot.latitude ?? num(store.latitude),
      longitude: snapshot.longitude ?? num(store.longitude),
    };
  }

  return {
    name: store.name,
    address: store.address,
    phone: store.phone,
    latitude: num(store.latitude),
    longitude: num(store.longitude),
  };
}

function customerPlace(reservation: DeliveryReservation, leg: ShipdayLeg) {
  return leg === "outbound"
    ? {
        address: formatAddress({
          address: reservation.deliveryAddress,
          postalCode: reservation.deliveryPostalCode,
          city: reservation.deliveryCity,
          country: reservation.deliveryCountry,
        }),
        latitude: num(reservation.deliveryLatitude),
        longitude: num(reservation.deliveryLongitude),
      }
    : {
        address: formatAddress({
          address: reservation.returnAddress,
          postalCode: reservation.returnPostalCode,
          city: reservation.returnCity,
          country: reservation.returnCountry,
        }),
        latitude: num(reservation.returnLatitude),
        longitude: num(reservation.returnLongitude),
      };
}

export function buildStopInput(
  reservation: DeliveryReservation,
  leg: ShipdayLeg,
  config: DeliveryConfig,
  reservationId: string,
): ShipdayStopInput {
  return {
    leg,
    reservationNumber: reservation.number,
    reservationUrl: `${config.appUrl}/dashboard/reservations/${reservationId}`,
    at: leg === "outbound" ? reservation.startDate : reservation.endDate,
    windowMinutes: config.windowMinutes,
    customer: reservation.customer,
    customerPlace: customerPlace(reservation, leg),
    storePlace: storePlace(reservation, leg),
    fallbackStorePhone: config.contactPhone,
    customerNotes: reservation.customerNotes?.trim() || null,
    items: reservation.items.map((item) => ({
      name: item.productSnapshot?.name || item.product?.name || "Matériel",
      quantity: item.quantity,
      serials: item.assignedUnits.map((unit) => unit.identifierSnapshot),
      // The machine QR link joins here once the per-machine QR feature is merged.
      qrUrl: null,
    })),
    sourceLabel: config.sourceLabel,
  };
}

export function buildLegOrder(
  reservation: DeliveryReservation,
  leg: ShipdayLeg,
  config: DeliveryConfig,
  reservationId: string,
): ShipdayOrderInput {
  return buildShipdayOrder(buildStopInput(reservation, leg, config, reservationId));
}
