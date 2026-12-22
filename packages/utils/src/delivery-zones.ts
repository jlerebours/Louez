import type { DeliveryPostalZone, DeliverySettings } from "@louez/types";

/**
 * Delivery priced by postal code: a store lists zones, each a set of postal
 * codes with one flat fee per leg. Pure rules, shared by the storefront, the
 * dashboard, the server that prices a booking and the API.
 */

/** Zones a store may define. */
export const MAX_DELIVERY_POSTAL_ZONES = 50;
/** Postal codes (or prefixes) one zone may list. */
export const MAX_POSTAL_CODES_PER_ZONE = 500;

const POSTAL_CODE_ENTRY = /^[A-Z0-9]{1,10}\*?$/;

/**
 * A postal code in its comparable form: no spaces or hyphens, upper case.
 * `76 000`, `76-000` and `76000` are the same code; so are `sw1a 1aa` and `SW1A1AA`.
 */
export function normalizePostalCode(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s-]+/g, "").toUpperCase();
}

/**
 * A zone's entry in its comparable form: an exact code (`76000`) or a prefix
 * ending in `*` (`76*`). Null when it is neither (empty, only `*`, a symbol).
 */
export function normalizePostalCodeEntry(value: string): string | null {
  const entry = normalizePostalCode(value);
  return POSTAL_CODE_ENTRY.test(entry) ? entry : null;
}

/** How specific an entry is: the longer it is, the narrower; an exact code beats a prefix of its length. */
const entrySpecificity = (entry: string): number =>
  entry.endsWith("*") ? entry.length - 1 : entry.length + 0.5;

const entryMatches = (entry: string, postalCode: string): boolean =>
  entry.endsWith("*") ? postalCode.startsWith(entry.slice(0, -1)) : postalCode === entry;

export interface PostalZoneMatch {
  zone: DeliveryPostalZone;
  /** The entry of the zone that matched, in its comparable form. */
  entry: string;
}

/**
 * The zone a postal code falls in: the most specific matching entry across all
 * zones, so `76*` in one zone and `76000` in another do not depend on their
 * order. Null when the code is empty or no zone lists it.
 */
export function findPostalZone(
  postalCode: string | null | undefined,
  zones: readonly DeliveryPostalZone[] | null | undefined,
): PostalZoneMatch | null {
  const code = normalizePostalCode(postalCode);
  if (!code || !zones) return null;

  let best: (PostalZoneMatch & { specificity: number }) | null = null;
  for (const zone of zones) {
    for (const raw of zone.postalCodes) {
      const entry = normalizePostalCodeEntry(raw);
      if (!entry || !entryMatches(entry, code)) continue;
      const specificity = entrySpecificity(entry);
      if (!best || specificity > best.specificity) best = { zone, entry, specificity };
    }
  }
  return best ? { zone: best.zone, entry: best.entry } : null;
}

/** Entries listed in more than one place (two zones, or twice in one), in their comparable form. */
export function findDuplicatedPostalCodeEntries(
  zones: readonly Pick<DeliveryPostalZone, "postalCodes">[],
): string[] {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const zone of zones) {
    for (const raw of zone.postalCodes) {
      const entry = normalizePostalCodeEntry(raw);
      if (!entry) continue;
      if (seen.has(entry)) duplicated.add(entry);
      seen.add(entry);
    }
  }
  return [...duplicated];
}

/** Whether the store prices its address legs by postal-code zone. */
export const isPostalZonePricing = (settings: Pick<DeliverySettings, "pricingMode"> | null | undefined): boolean =>
  settings?.pricingMode === "postal_zones";

/** What a leg's address gives pricing: its routed distance (distance mode) and its postal code (zone mode). */
export interface DeliveryLegMeasure {
  distanceKm: number | null;
  postalCode: string | null;
}

export type DeliveryZoneCheck =
  | { valid: true; zone: DeliveryPostalZone }
  | {
      valid: false;
      errorKey: "errors.deliveryPostalCodeUnknown" | "errors.deliveryZoneNotServed";
      errorParams?: { postalCode: string };
    };

/**
 * Whether a postal code is delivered: it must be known and fall in a zone.
 * The refusal keys are the storefront's and the server's translation keys.
 */
export function checkDeliveryPostalCode(
  postalCode: string | null | undefined,
  zones: readonly DeliveryPostalZone[] | null | undefined,
): DeliveryZoneCheck {
  const code = normalizePostalCode(postalCode);
  if (!code) return { valid: false, errorKey: "errors.deliveryPostalCodeUnknown" };
  const match = findPostalZone(code, zones);
  if (!match) {
    return { valid: false, errorKey: "errors.deliveryZoneNotServed", errorParams: { postalCode: code } };
  }
  return { valid: true, zone: match.zone };
}

/**
 * The flat fee of a booking in zone pricing: one forfait for the whole
 * booking, outbound and return together, not one per leg. When the two legs
 * fall in different zones, the dearer forfait applies. Legs at the store
 * (null postal code) add nothing; no delivered leg costs 0.
 */
export function calculateZoneDeliveryFee(
  postalCodes: readonly (string | null | undefined)[],
  settings: Pick<DeliverySettings, "postalZones">,
): number {
  let fee = 0;
  for (const postalCode of postalCodes) {
    const match = findPostalZone(postalCode, settings.postalZones);
    if (match) fee = Math.max(fee, match.zone.fee);
  }
  return Math.round(fee * 100) / 100;
}
