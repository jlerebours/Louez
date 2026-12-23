const SHIPDAY_API_BASE = "https://api.shipday.com";

export const SHIPDAY_PROVIDER_KEY = "shipday";

export class ShipdayApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly operation: string,
  ) {
    super(message);
    this.name = "ShipdayApiError";
  }
}

/** Fields Louez sends. Shipday names are restaurant-oriented: `restaurant*` is the pickup point. */
export interface ShipdayOrderInput {
  orderNumber: string;
  customerName: string;
  customerAddress: string;
  customerPhoneNumber: string;
  customerEmail?: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPhoneNumber?: string;
  expectedDeliveryDate: string;
  expectedPickupTime: string;
  expectedDeliveryTime: string;
  deliveryWindowInMinutes: number;
  pickupLatitude?: number;
  pickupLongitude?: number;
  deliveryLatitude?: number;
  deliveryLongitude?: number;
  orderItem: Array<{
    name: string;
    unitPrice: number;
    quantity: number;
    detail?: string;
  }>;
  pickupInstruction?: string;
  deliveryInstruction?: string;
  orderSource: string;
  paymentMethod: "credit_card";
  totalOrderCost: number;
}

type FetchLike = typeof fetch;

function authHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Basic ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

async function readError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  return text.slice(0, 500);
}

async function request(params: {
  operation: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  apiKey: string;
  body?: unknown;
  fetchImpl?: FetchLike;
}): Promise<Response> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const response = await fetchImpl(`${SHIPDAY_API_BASE}${params.path}`, {
    method: params.method,
    headers: authHeaders(params.apiKey),
    body: params.body === undefined ? undefined : JSON.stringify(params.body),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new ShipdayApiError(
      `Shipday ${params.operation} failed (${response.status}): ${await readError(response)}`,
      response.status,
      params.operation,
    );
  }

  return response;
}

/** Shipday answers 200 with `success: false` on some validation errors. */
async function readJson(response: Response, operation: string): Promise<Record<string, unknown>> {
  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json || typeof json !== "object") {
    throw new ShipdayApiError(`Shipday ${operation} returned no JSON`, response.status, operation);
  }
  if (json.success === false) {
    throw new ShipdayApiError(
      `Shipday ${operation} rejected: ${String(json.response ?? "unknown")}`,
      response.status,
      operation,
    );
  }
  return json;
}

export async function insertShipdayOrder(params: {
  apiKey: string;
  order: ShipdayOrderInput;
  fetchImpl?: FetchLike;
}): Promise<{ orderId: number }> {
  const response = await request({
    operation: "order insert",
    method: "POST",
    path: "/orders",
    apiKey: params.apiKey,
    body: params.order,
    fetchImpl: params.fetchImpl,
  });
  const json = await readJson(response, "order insert");
  const orderId = Number(json.orderId);
  if (!Number.isSafeInteger(orderId)) {
    throw new ShipdayApiError("Shipday order insert returned no orderId", response.status, "order insert");
  }
  return { orderId };
}

export async function editShipdayOrder(params: {
  apiKey: string;
  orderId: number;
  order: ShipdayOrderInput;
  fetchImpl?: FetchLike;
}): Promise<void> {
  // The edit endpoint names the order number `orderNo`, not `orderNumber`.
  const { orderNumber, ...rest } = params.order;
  const response = await request({
    operation: "order edit",
    method: "PUT",
    path: `/order/edit/${params.orderId}`,
    apiKey: params.apiKey,
    body: { ...rest, orderId: params.orderId, orderNo: orderNumber },
    fetchImpl: params.fetchImpl,
  });
  await readJson(response, "order edit");
}

export async function deleteShipdayOrder(params: {
  apiKey: string;
  orderId: number;
  fetchImpl?: FetchLike;
}): Promise<void> {
  try {
    await request({
      operation: "order delete",
      method: "DELETE",
      path: `/orders/${params.orderId}`,
      apiKey: params.apiKey,
      fetchImpl: params.fetchImpl,
    });
  } catch (error) {
    // Already gone on the Shipday side: the goal is reached.
    if (error instanceof ShipdayApiError && error.status === 404) return;
    throw error;
  }
}

/** Cheapest authenticated call. Not covered by the public doc pages read so far: confirm on a trial account. */
export async function testShipdayConnection(params: {
  apiKey: string;
  fetchImpl?: FetchLike;
}): Promise<void> {
  await request({
    operation: "connection test",
    method: "GET",
    path: "/carriers",
    apiKey: params.apiKey,
    fetchImpl: params.fetchImpl,
  });
}

export function isShipdayAuthError(error: unknown): boolean {
  return error instanceof ShipdayApiError && (error.status === 401 || error.status === 403);
}
