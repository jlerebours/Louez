import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ShipdayApiError,
  deleteShipdayOrder,
  editShipdayOrder,
  insertShipdayOrder,
  type ShipdayOrderInput,
} from "./shipday-client";

const order = { orderNumber: "R-1-A", customerName: "A" } as unknown as ShipdayOrderInput;

function fakeFetch(status: number, body: unknown, calls: Array<{ url: string; init: RequestInit }> = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(body === null ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
}

test("insert posts the order with Basic auth and returns the id", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const result = await insertShipdayOrder({
    apiKey: "KEY",
    order,
    fetchImpl: fakeFetch(200, { success: true, response: "ok", orderId: 6355523 }, calls),
  });
  assert.equal(result.orderId, 6355523);
  assert.equal(calls[0].url, "https://api.shipday.com/orders");
  assert.equal(calls[0].init.method, "POST");
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, "Basic KEY");
});

test("insert surfaces a 200 with success false", async () => {
  await assert.rejects(
    insertShipdayOrder({ apiKey: "K", order, fetchImpl: fakeFetch(200, { success: false, response: "bad phone" }) }),
    (error) => error instanceof ShipdayApiError && /bad phone/.test(error.message),
  );
});

test("insert surfaces an HTTP error with its status", async () => {
  await assert.rejects(
    insertShipdayOrder({ apiKey: "K", order, fetchImpl: fakeFetch(401, { message: "no" }) }),
    (error) => error instanceof ShipdayApiError && error.status === 401,
  );
});

test("edit renames orderNumber to orderNo and targets the order id", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  await editShipdayOrder({
    apiKey: "K",
    orderId: 99,
    order,
    fetchImpl: fakeFetch(200, { success: true, response: "updated" }, calls),
  });
  assert.equal(calls[0].url, "https://api.shipday.com/order/edit/99");
  assert.equal(calls[0].init.method, "PUT");
  const sent = JSON.parse(String(calls[0].init.body));
  assert.equal(sent.orderNo, "R-1-A");
  assert.equal(sent.orderNumber, undefined);
  assert.equal(sent.orderId, 99);
});

test("delete accepts 204 and treats 404 as already gone", async () => {
  await deleteShipdayOrder({ apiKey: "K", orderId: 1, fetchImpl: fakeFetch(204, null) });
  await deleteShipdayOrder({ apiKey: "K", orderId: 1, fetchImpl: fakeFetch(404, { message: "nf" }) });
  await assert.rejects(deleteShipdayOrder({ apiKey: "K", orderId: 1, fetchImpl: fakeFetch(500, {}) }));
});
