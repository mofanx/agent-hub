import assert from "node:assert/strict";
import test from "node:test";
import { HubClient, type SocketLike } from "./client.ts";

class FakeSocket implements SocketLike {
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  sent: string[] = [];
  closed = false;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  fireOpen(): void {
    this.onopen?.call(this, {});
  }
  fireError(): void {
    this.onerror?.call(this, {});
  }
  fireClose(code?: number, reason?: string): void {
    this.onclose?.call(this, { code, reason });
  }
}

function installWindow(): void {
  (globalThis as unknown as { window: unknown }).window = globalThis;
}

async function waitFor(cond: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now();
  while (!cond()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test("custom transport error without close reconnects and triggers onExhausted", async () => {
  installWindow();
  const sockets: FakeSocket[] = [];
  let exhausted = 0;
  const client = new HubClient({
    maxReconnectDelayMs: 5,
    exhaustAfter: 2,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    onExhausted: () => {
      exhausted++;
    },
  });
  client.connect("wss://gw.example/hub/h1", () => {}, () => {});
  assert.equal(sockets.length, 1);
  sockets[0].fireError();
  assert.equal(client.connectionState, "reconnecting");
  await waitFor(() => sockets.length >= 2);
  sockets[1].fireError();
  assert.equal(exhausted, 1);
  client.disconnect();
});

test("transport error routes through close lifecycle once", async () => {
  installWindow();
  const sockets: FakeSocket[] = [];
  const client = new HubClient({
    maxReconnectDelayMs: 5,
    exhaustAfter: 4,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
  });
  let closes = 0;
  client.addEventListener("close", () => {
    closes++;
  });
  client.connect("wss://gw.example/hub/h1", () => {}, () => {});
  sockets[0].fireError();
  sockets[0].fireClose(1006, "late close");
  assert.equal(closes, 1);
  await waitFor(() => sockets.length >= 2);
  assert.equal(sockets.length, 2);
  client.disconnect();
});

test("error then close from browser-like transport still reconnects once", async () => {
  installWindow();
  const sockets: FakeSocket[] = [];
  const client = new HubClient({
    maxReconnectDelayMs: 5,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
  });
  let closes = 0;
  client.addEventListener("close", () => {
    closes++;
  });
  client.connect("wss://gw.example/hub/h1", () => {}, () => {});
  sockets[0].fireError();
  sockets[0].fireClose(4001, "unauthorized");
  assert.equal(closes, 1);
  await waitFor(() => sockets.length >= 2);
  assert.equal(sockets.length, 2);
  client.disconnect();
});

test("stale socket events are ignored after socket replacement on reconnect", async () => {
  installWindow();
  const sockets: FakeSocket[] = [];
  const client = new HubClient({
    maxReconnectDelayMs: 5,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
  });
  let opens = 0;
  client.addEventListener("open", () => {
    opens++;
  });
  client.connect("wss://gw.example/hub/h1", () => {}, () => {});
  sockets[0].fireError();
  await waitFor(() => sockets.length >= 2);
  sockets[1].fireOpen();
  assert.equal(opens, 1);
  sockets[0].fireOpen();
  assert.equal(opens, 1);
  client.disconnect();
});
