import { useState, useMemo, useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { LegMethod } from "@louez/types";
import { isPostalZonePricing, normalizePostalCode } from "@louez/utils";

import {
  calculateHaversineDistance,
  calculateDeliveryFee,
  validateDelivery,
  validateDeliveryLeg,
} from "@/lib/utils/geo";
import { orpc } from "@/lib/orpc/react";
import { fetchDeliveryDistanceKm } from "@/lib/utils/delivery-distance";

import { lacksChosenPlace } from "@/app/(dashboard)/dashboard/reservations/util.delivery-leg-choice";
import type { ReservationDelivery, StoreDeliveryInfo } from "../types";

/**
 * A leg's error when it goes to an address with no place chosen: it cannot
 * be measured, so the edit cannot be saved until the address is chosen from
 * the list, placed on the map, or the leg is switched to the store.
 */
export const ADDRESS_NOT_CHOSEN = "addressNotChosen";

const errorOf = (leg: DeliveryLegState) =>
  leg.error ??
  (lacksChosenPlace({
    method: leg.method,
    latitude: leg.address.latitude,
    longitude: leg.address.longitude,
  })
    ? ADDRESS_NOT_CHOSEN
    : null);

export interface DeliveryLegAddress {
  address: string;
  city: string;
  postalCode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
}

export interface DeliveryLegState {
  method: LegMethod;
  locationId: string | null;
  address: DeliveryLegAddress;
  distance: number | null;
  fee: number;
  error: string | null;
  /** The store prices by postal-code zone: the leg shows its postal code, not a distance. */
  isZonePricing?: boolean;
}

export interface EditDeliveryState {
  outbound: DeliveryLegState;
  inbound: DeliveryLegState;
  totalFee: number;
  hasDeliveryLegs: boolean;
  isCalculating: boolean;
  isDeliveryIncluded: boolean;
}

function buildInitialLegState(
  method: LegMethod,
  locationId: string | null,
  address: string | null,
  city: string | null,
  postalCode: string | null,
  country: string | null,
  latitude: string | null,
  longitude: string | null,
  distanceKm: string | null,
  fee: number,
): DeliveryLegState {
  return {
    method,
    locationId,
    address: {
      address: address ?? "",
      city: city ?? "",
      postalCode: postalCode ?? "",
      country: country ?? "FR",
      latitude: latitude ? parseFloat(latitude) : null,
      longitude: longitude ? parseFloat(longitude) : null,
    },
    distance: distanceKm ? parseFloat(distanceKm) : null,
    fee,
    error: null,
  };
}

interface UseEditReservationDeliveryParams {
  storeDelivery: StoreDeliveryInfo | null;
  initialDelivery: ReservationDelivery;
  subtotal: number;
}

export function useEditReservationDelivery({
  storeDelivery,
  initialDelivery,
  subtotal,
}: UseEditReservationDeliveryParams) {
  const queryClient = useQueryClient();
  const initialDeliveryFee = parseFloat(initialDelivery.deliveryFee ?? "0");
  const outboundRequestIdRef = useRef(0);
  const inboundRequestIdRef = useRef(0);

  // Split original fee proportionally between legs for initialization
  const [outbound, setOutbound] = useState<DeliveryLegState>(() =>
    buildInitialLegState(
      initialDelivery.outboundMethod,
      initialDelivery.pickupLocationId,
      initialDelivery.deliveryAddress,
      initialDelivery.deliveryCity,
      initialDelivery.deliveryPostalCode,
      initialDelivery.deliveryCountry,
      initialDelivery.deliveryLatitude,
      initialDelivery.deliveryLongitude,
      initialDelivery.deliveryDistanceKm,
      initialDeliveryFee,
    ),
  );

  const [inbound, setInbound] = useState<DeliveryLegState>(() =>
    buildInitialLegState(
      initialDelivery.returnMethod,
      initialDelivery.returnLocationId,
      initialDelivery.returnAddress,
      initialDelivery.returnCity,
      initialDelivery.returnPostalCode,
      initialDelivery.returnCountry,
      initialDelivery.returnLatitude,
      initialDelivery.returnLongitude,
      initialDelivery.returnDistanceKm,
      0, // Return fee is part of the combined deliveryFee
    ),
  );

  const isDeliveryIncluded = storeDelivery?.settings.mode === "included";
  const isZonePricing = isPostalZonePricing(storeDelivery?.settings);
  const [outboundIsCalculating, setOutboundIsCalculating] = useState(false);
  const [inboundIsCalculating, setInboundIsCalculating] = useState(false);

  // Recalculate fees when distances or subtotal change
  const fees = useMemo(() => {
    if (!storeDelivery) {
      return { outboundFee: 0, returnFee: 0, totalFee: 0 };
    }

    if (isDeliveryIncluded) {
      return { outboundFee: 0, returnFee: 0, totalFee: 0 };
    }

    const outDist = outbound.method === "address" ? outbound.distance : null;
    const retDist = inbound.method === "address" ? inbound.distance : null;

    const result = calculateDeliveryFee(
      {
        outbound:
          outbound.method === "address"
            ? { distanceKm: outDist, postalCode: outbound.address.postalCode || null }
            : null,
        return:
          inbound.method === "address"
            ? { distanceKm: retDist, postalCode: inbound.address.postalCode || null }
            : null,
      },
      storeDelivery.settings,
      subtotal,
    );
    // One flat fee per booking, carried by the first leg delivered.
    if (isPostalZonePricing(storeDelivery.settings) && outbound.method !== "address") {
      return { outboundFee: 0, returnFee: result.totalFee, totalFee: result.totalFee };
    }
    return result;
  }, [
    storeDelivery,
    isDeliveryIncluded,
    outbound.method,
    outbound.distance,
    outbound.address.postalCode,
    inbound.method,
    inbound.distance,
    inbound.address.postalCode,
    subtotal,
  ]);

  const recalculateDistance = useCallback(
    (
      _leg: "outbound" | "inbound",
      address: DeliveryLegAddress,
    ): Promise<{ distance: number | null; error: string | null; postalCode: string | null }> => {
      if (!storeDelivery?.latitude || !storeDelivery?.longitude) {
        return Promise.resolve({ distance: null, error: null, postalCode: null });
      }

      if (!address.latitude || !address.longitude) {
        return Promise.resolve({ distance: null, error: null, postalCode: null });
      }

      if (isPostalZonePricing(storeDelivery.settings)) {
        // Priced by zone: the address's postal code is read from its coordinates.
        const { latitude, longitude } = address;
        return queryClient
          .fetchQuery(
            orpc.public.address.reverseGeocode.queryOptions({ input: { latitude, longitude } }),
          )
          .then((found) => found.details?.postalCode ?? null)
          .catch(() => null)
          .then((found) => {
            const postalCode = normalizePostalCode(found);
            const validation = validateDeliveryLeg(
              { distanceKm: null, postalCode },
              storeDelivery.settings,
            );
            return {
              distance: null,
              error: validation.valid ? null : (validation.errorKey ?? null),
              postalCode,
            };
          });
      }

      const storeLatitude = storeDelivery.latitude;
      const storeLongitude = storeDelivery.longitude;

      const distancePromise = fetchDeliveryDistanceKm(queryClient, {
        originLatitude: storeLatitude,
        originLongitude: storeLongitude,
        destinationLatitude: address.latitude,
        destinationLongitude: address.longitude,
      }).catch(() =>
        calculateHaversineDistance(
          storeLatitude,
          storeLongitude,
          address.latitude!,
          address.longitude!,
        ),
      );

      return distancePromise.then((distance) => {
        const validation = validateDelivery(distance, storeDelivery.settings);
        if (!validation.valid) {
          return { distance, error: validation.errorKey ?? null, postalCode: null };
        }

        return { distance, error: null, postalCode: null };
      });
    },
    [queryClient, storeDelivery],
  );

  const setOutboundMethod = useCallback(
    (method: LegMethod) => {
      if (method === "store") {
        outboundRequestIdRef.current += 1;
        setOutboundIsCalculating(false);
        setOutbound((prev) => ({
          ...prev,
          method: "store",
          distance: null,
          fee: 0,
          error: null,
        }));
      } else {
        setOutbound((prev) => ({ ...prev, method: "address" }));
        setOutboundIsCalculating(true);
        const requestId = ++outboundRequestIdRef.current;
        void recalculateDistance("outbound", outbound.address).then(
          ({ distance, error, postalCode }) => {
            if (requestId !== outboundRequestIdRef.current) return;
            setOutboundIsCalculating(false);
            setOutbound((prev) => ({
              ...prev,
              distance,
              error,
              address: postalCode === null ? prev.address : { ...prev.address, postalCode },
            }));
          },
        );
      }
    },
    [outbound.address, recalculateDistance],
  );

  const setOutboundLocationId = useCallback((locationId: string | null) => {
    setOutbound((prev) => ({
      ...prev,
      locationId,
    }));
  }, []);

  const setInboundMethod = useCallback(
    (method: LegMethod) => {
      if (method === "store") {
        inboundRequestIdRef.current += 1;
        setInboundIsCalculating(false);
        setInbound((prev) => ({
          ...prev,
          method: "store",
          distance: null,
          fee: 0,
          error: null,
        }));
      } else {
        setInbound((prev) => ({ ...prev, method: "address" }));
        setInboundIsCalculating(true);
        const requestId = ++inboundRequestIdRef.current;
        void recalculateDistance("inbound", inbound.address).then(
          ({ distance, error, postalCode }) => {
            if (requestId !== inboundRequestIdRef.current) return;
            setInboundIsCalculating(false);
            setInbound((prev) => ({
              ...prev,
              distance,
              error,
              address: postalCode === null ? prev.address : { ...prev.address, postalCode },
            }));
          },
        );
      }
    },
    [inbound.address, recalculateDistance],
  );

  const setInboundLocationId = useCallback((locationId: string | null) => {
    setInbound((prev) => ({
      ...prev,
      locationId,
    }));
  }, []);

  const setOutboundAddress = useCallback(
    (address: DeliveryLegAddress) => {
      const requestId = ++outboundRequestIdRef.current;
      setOutboundIsCalculating(true);
      setOutbound((prev) => ({
        ...prev,
        address: isPostalZonePricing(storeDelivery?.settings)
          ? { ...address, postalCode: "" }
          : address,
        distance: null,
        error: null,
      }));
      void recalculateDistance("outbound", address).then(({ distance, error, postalCode }) => {
        if (requestId !== outboundRequestIdRef.current) return;
        setOutboundIsCalculating(false);
        setOutbound((prev) => ({
          ...prev,
          address: postalCode === null ? address : { ...address, postalCode },
          distance,
          error,
        }));
      });
    },
    [recalculateDistance, storeDelivery],
  );

  const setInboundAddress = useCallback(
    (address: DeliveryLegAddress) => {
      const requestId = ++inboundRequestIdRef.current;
      setInboundIsCalculating(true);
      setInbound((prev) => ({
        ...prev,
        address: isPostalZonePricing(storeDelivery?.settings)
          ? { ...address, postalCode: "" }
          : address,
        distance: null,
        error: null,
      }));
      void recalculateDistance("inbound", address).then(({ distance, error, postalCode }) => {
        if (requestId !== inboundRequestIdRef.current) return;
        setInboundIsCalculating(false);
        setInbound((prev) => ({
          ...prev,
          address: postalCode === null ? address : { ...address, postalCode },
          distance,
          error,
        }));
      });
    },
    [recalculateDistance, storeDelivery],
  );

  const hasDeliveryLegs = outbound.method === "address" || inbound.method === "address";

  // The rule holds only when the form shows and sends its delivery section
  // (a store with delivery or several locations): without one, the person
  // has no field to choose an address in, and the edit neither checks nor
  // rewrites the legs.
  const outboundError = storeDelivery ? errorOf(outbound) : outbound.error;
  const inboundError = storeDelivery ? errorOf(inbound) : inbound.error;
  const hasErrors = outboundError !== null || inboundError !== null;
  const isCalculating = outboundIsCalculating || inboundIsCalculating;

  return {
    outbound: { ...outbound, error: outboundError, fee: fees.outboundFee, isZonePricing },
    inbound: { ...inbound, error: inboundError, fee: fees.returnFee, isZonePricing },
    totalFee: fees.totalFee,
    hasDeliveryLegs,
    hasErrors,
    isCalculating,
    isDeliveryIncluded,
    setOutboundMethod,
    setInboundMethod,
    setOutboundLocationId,
    setInboundLocationId,
    setOutboundAddress,
    setInboundAddress,
  };
}
