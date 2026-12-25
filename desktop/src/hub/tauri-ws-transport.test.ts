import assert from "node:assert/strict";
import test from "node:test";
import {
  adaptResolvedGatewayUrl,
  clearResolveCache,
  resolveGateway,
} from "./tauri-ws-transport.ts";

test("adaptResolvedGatewayUrl matches ws/wss scheme to the requested address", () => {
  assert.equal(
    adaptResolvedGatewayUrl("wss://gw.example/hub/abc", "ws://gw.example"),
    "ws://gw.example/hub/abc",
  );
  assert.equal(
    adaptResolvedGatewayUrl("ws://gw.example/hub/abc", "wss://gw.example"),
    "wss://gw.example/hub/abc",
  );
  assert.equal(
    adaptResolvedGatewayUrl("/hub/abc", "wss://gw.example:8788/"),
    "wss://gw.example:8788/hub/abc",
  );
  assert.equal(adaptResolvedGatewayUrl("ftp://gw.example/hub/abc", "wss://gw.example"), null);
});

test("resolveGateway adapts returned URL and caches result", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ publicUrl: "wss://gw.example/hub/hub-1" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    clearResolveCache("ws://gw.example", "tok-a");
    const resolved = await resolveGateway("ws://gw.example", "tok-a");
    assert.equal(resolved, "ws://gw.example/hub/hub-1");
    const cached = await resolveGateway("ws://gw.example", "tok-a");
    assert.equal(cached, "ws://gw.example/hub/hub-1");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearResolveCache("ws://gw.example", "tok-a");
  }
});

test("resolveGateway aborts hanging requests after timeout and falls back to address", async () => {
  const originalFetch = globalThis.fetch;
  let aborted = false;
  globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("aborted", "AbortError"));
      });
    });
  }) as typeof fetch;
  try {
    clearResolveCache("wss://slow.example", "tok-b");
    const started = Date.now();
    const resolved = await resolveGateway("wss://slow.example", "tok-b", 20);
    assert.equal(resolved, "wss://slow.example");
    assert.equal(aborted, true);
    assert.ok(Date.now() - started < 500);
  } finally {
    globalThis.fetch = originalFetch;
    clearResolveCache("wss://slow.example", "tok-b");
  }
});

test("resolveGateway returns already-resolved /hub/ address without fetch", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    throw new Error("should not fetch");
  }) as typeof fetch;
  try {
    const address = "wss://gw.example/hub/already";
    assert.equal(await resolveGateway(address, "tok-c"), address);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
