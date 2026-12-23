import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { parseShipdayOrderNumber, type ShipdayLeg } from "./shipday-order-payload";

export const SHIPDAY_WEBHOOK_EVENTS = [
  "ORDER_ASSIGNED",
  "ORDER_ACCEPTED_AND_STARTED",
  "ORDER_ONTHEWAY",
  "ORDER_COMPLETED",
  "ORDER_FAILED",
  "ORDER_INCOMPLETE",
  "ORDER_DELETE",
  "ORDER_INSERTED",
  "ORDER_PIKEDUP",
  "ORDER_UNASSIGNED",
  "ORDER_PIKEDUP_REMOVED",
  "ORDER_ONTHEWAY_REMOVED",
  "ORDER_POD_UPLOAD",
] as const;

export type ShipdayWebhookEvent = (typeof SHIPDAY_WEBHOOK_EVENTS)[number];

/** What the dashboard shows for a leg. Louez never maps these onto the reservation status. */
export const SHIPDAY_STOP_STATUSES = [
  "inserted",
  "assigned",
  "started",
  "picked_up",
  "on_the_way",
  "delivered",
  "failed",
  "incomplete",
  "deleted",
] as const;

export type ShipdayStopStatus = (typeof SHIPDAY_STOP_STATUSES)[number];

const EVENT_TO_STATUS: Partial<Record<ShipdayWebhookEvent, ShipdayStopStatus>> = {
  ORDER_INSERTED: "inserted",
  ORDER_ASSIGNED: "assigned",
  ORDER_UNASSIGNED: "inserted",
  ORDER_ACCEPTED_AND_STARTED: "started",
  ORDER_PIKEDUP: "picked_up",
  ORDER_PIKEDUP_REMOVED: "started",
  ORDER_ONTHEWAY: "on_the_way",
  ORDER_ONTHEWAY_REMOVED: "picked_up",
  ORDER_COMPLETED: "delivered",
  ORDER_FAILED: "failed",
  ORDER_INCOMPLETE: "incomplete",
  ORDER_DELETE: "deleted",
};

/** Final states: a later event does not reopen the leg, except a delete or a proof upload. */
const TERMINAL_STATUSES: ReadonlySet<ShipdayStopStatus> = new Set(["delivered", "failed", "deleted"]);

export function isTerminalShipdayStatus(status: string | null | undefined): boolean {
  return status != null && TERMINAL_STATUSES.has(status as ShipdayStopStatus);
}

const carrierSchema = z
  .object({
    id: z.number().nullish(),
    name: z.string().nullish(),
    phone: z.string().nullish(),
  })
  .passthrough();

export const shipdayWebhookSchema = z
  .object({
    timestamp: z.number().int().nonnegative(),
    event: z.string().min(1),
    order_status: z.string().nullish(),
    order: z
      .object({
        id: z.number().nullish(),
        order_number: z.string().min(1),
        podUrls: z.array(z.string()).nullish(),
        delivery_time: z.number().nullish(),
      })
      .passthrough(),
    carrier: carrierSchema.nullish(),
  })
  .passthrough();

export interface ShipdayStopUpdate {
  reservationNumber: string;
  leg: ShipdayLeg;
  providerOrderId: number | null;
  /** Null when the event does not move the status (proof upload, unknown event). */
  status: ShipdayStopStatus | null;
  eventAt: Date;
  carrier: { name: string | null; phone: string | null } | null;
  /** Null: this event carries no proof list, keep what is stored. */
  podUrls: string[] | null;
  deliveredAt: Date | null;
}

/** Only https URLs reach the dashboard (the payload is untrusted input). */
function safePodUrls(urls: string[] | null | undefined): string[] | null {
  if (!urls) return null;
  return urls.filter((url) => /^https:\/\//i.test(url)).slice(0, 10);
}

export function parseShipdayWebhook(body: unknown): ShipdayStopUpdate | null {
  const parsed = shipdayWebhookSchema.safeParse(body);
  if (!parsed.success) return null;

  const { timestamp, event, order, carrier } = parsed.data;
  const ref = parseShipdayOrderNumber(order.order_number);
  if (!ref) return null;

  const status = EVENT_TO_STATUS[event as ShipdayWebhookEvent] ?? null;
  const unassigned = event === "ORDER_UNASSIGNED";

  return {
    reservationNumber: ref.reservationNumber,
    leg: ref.leg,
    providerOrderId: typeof order.id === "number" ? order.id : null,
    status,
    eventAt: new Date(timestamp),
    carrier:
      unassigned || !carrier
        ? unassigned
          ? { name: null, phone: null }
          : null
        : { name: carrier.name ?? null, phone: carrier.phone ?? null },
    podUrls: safePodUrls(order.podUrls),
    deliveredAt:
      status === "delivered"
        ? new Date(typeof order.delivery_time === "number" ? order.delivery_time : timestamp)
        : null,
  };
}

export function hashWebhookToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The token is shown once at generation; only its hash is stored. */
export function webhookTokenMatches(received: string | null, expectedHash: string): boolean {
  if (!received) return false;
  const a = Buffer.from(hashWebhookToken(received));
  const b = Buffer.from(expectedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}
