/**
 * A delivery past the store's maximum distance, in the back office: the
 * owner may deliver anyway (they set the fee themselves), the storefront never.
 * `beyondRangeFee` is that fee, present only once the owner accepted.
 */

/** Whether a leg's distance check lets the creation through. */
export function acceptsDeliveryDistance(
  validation: { valid: boolean; errorKey?: string },
  beyondRangeFee: number | undefined,
): boolean {
  if (validation.valid) return true;
  // Only the distance itself can be overridden: a store that does not deliver still refuses.
  return beyondRangeFee !== undefined && validation.errorKey === "errors.deliveryTooFar";
}

/**
 * Same for a store pricing by postal-code zone: the owner may deliver to a
 * postal code outside every open zone (or one that could not be read) and
 * set the fee. A store that does not deliver still refuses.
 */
export function acceptsDeliveryZone(
  validation: { valid: boolean; errorKey?: string },
  beyondRangeFee: number | undefined,
): boolean {
  if (validation.valid) return true;
  return (
    beyondRangeFee !== undefined &&
    (validation.errorKey === "errors.deliveryZoneNotServed" ||
      validation.errorKey === "errors.deliveryPostalCodeUnknown")
  );
}

/** The reservation's delivery fee: the owner's for an accepted delivery past the distance. */
export function resolveDeliveryFee({
  hasAnyDelivery,
  beyondRangeFee,
  computedFee,
}: {
  hasAnyDelivery: boolean;
  beyondRangeFee: number | undefined;
  computedFee: () => number;
}): number {
  if (!hasAnyDelivery) return 0;
  return beyondRangeFee ?? computedFee();
}
