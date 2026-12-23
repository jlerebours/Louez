import { isTerminalShipdayStatus } from "@/lib/integrations/providers/shipday/shipday-webhook";
import type { ShipdayLeg } from "@/lib/integrations/providers/shipday/shipday-order-payload";

export const MAX_DELIVERY_SYNC_ATTEMPTS = 8;

export type StopAction =
  /** Create the order, or update it when it already exists. */
  | "upsert"
  /** Remove the order from the driver app. */
  | "delete"
  /** The driver already has the machine: warn the team, touch nothing. */
  | "alert_cancel_after_pickup"
  /** Nothing to send. */
  | "noop";

/** Statuses from which a delete is safe: no driver has the machine yet. */
const BEFORE_PICKUP = new Set(["inserted", "assigned", "started"]);

/**
 * Whether a leg belongs in the driver app. A confirmed reservation sends both
 * legs that go to an address. An ongoing one already left the store: only the
 * return is left. A test reservation never reaches a driver.
 */
export function legShouldExist(params: {
  reservationStatus: string;
  isTest: boolean;
  leg: ShipdayLeg;
  method: string | null | undefined;
}): boolean {
  if (params.isTest) return false;
  if (params.method !== "address") return false;
  if (params.reservationStatus === "confirmed") return true;
  if (params.reservationStatus === "ongoing") return params.leg === "return";
  return false;
}

export function planStop(params: {
  shouldExist: boolean;
  providerOrderId: number | null;
  providerStatus: string | null;
  payloadHash: string | null;
  nextPayloadHash: string | null;
  synced: boolean;
}): StopAction {
  const { shouldExist, providerOrderId, providerStatus } = params;

  if (shouldExist) {
    // A delivered or failed leg is history: editing it would reopen a finished job.
    if (providerOrderId !== null && isTerminalShipdayStatus(providerStatus)) return "noop";
    if (
      params.synced &&
      providerOrderId !== null &&
      params.nextPayloadHash !== null &&
      params.nextPayloadHash === params.payloadHash
    ) {
      return "noop";
    }
    return "upsert";
  }

  if (providerOrderId === null) return "noop";
  if (isTerminalShipdayStatus(providerStatus)) return "noop";
  if (providerStatus === null || BEFORE_PICKUP.has(providerStatus)) return "delete";
  return "alert_cancel_after_pickup";
}

/** 2^n minutes, one day at most. */
export function nextRetryDate(attemptCount: number, now = new Date()): Date {
  const minutes = Math.min(24 * 60, 2 ** Math.max(0, attemptCount));
  return new Date(now.getTime() + minutes * 60_000);
}

export interface StoredStopState {
  providerStatus: string | null;
  providerStatusAt: Date | null;
  carrierName: string | null;
  carrierPhone: string | null;
  deliveredAt: Date | null;
  podUrls: string[] | null;
}

export interface StopUpdate {
  status: string | null;
  eventAt: Date;
  carrier: { name: string | null; phone: string | null } | null;
  podUrls: string[] | null;
  deliveredAt: Date | null;
}

/**
 * Applies a webhook event to a stored leg. Returns null when the event changes
 * nothing, so a replayed or late event is harmless: an event older than the
 * stored status is dropped (Shipday gives no delivery order guarantee).
 */
export function applyStopUpdate(current: StoredStopState, update: StopUpdate): StoredStopState | null {
  if (current.providerStatusAt && update.eventAt.getTime() < current.providerStatusAt.getTime()) {
    return null;
  }

  const podUrls = update.podUrls
    ? [...new Set([...(current.podUrls ?? []), ...update.podUrls])]
    : current.podUrls;

  const next: StoredStopState = {
    providerStatus: update.status ?? current.providerStatus,
    providerStatusAt: update.eventAt,
    carrierName: update.carrier ? update.carrier.name : current.carrierName,
    carrierPhone: update.carrier ? update.carrier.phone : current.carrierPhone,
    deliveredAt: update.deliveredAt ?? (update.status && update.status !== "delivered" ? null : current.deliveredAt),
    podUrls,
  };

  const unchanged =
    next.providerStatus === current.providerStatus &&
    next.carrierName === current.carrierName &&
    next.carrierPhone === current.carrierPhone &&
    next.deliveredAt?.getTime() === current.deliveredAt?.getTime() &&
    JSON.stringify(next.podUrls) === JSON.stringify(current.podUrls) &&
    next.providerStatusAt?.getTime() === current.providerStatusAt?.getTime();

  return unchanged ? null : next;
}
