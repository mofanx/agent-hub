import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isExternalUrl, openExternal } from "./commands.ts";

test("isExternalUrl only accepts http/https/mailto", () => {
  assert.equal(isExternalUrl("https://example.com/a?b=1"), true);
  assert.equal(isExternalUrl("http://localhost:8787"), true);
  assert.equal(isExternalUrl("mailto:a@b.com"), true);
  assert.equal(isExternalUrl("javascript:alert(1)"), false);
  assert.equal(isExternalUrl("file:///etc/passwd"), false);
  assert.equal(isExternalUrl("relative/path"), false);
});

test("openExternal delegates http(s)/mailto to system opener and rejects other schemes", async () => {
  const opened: string[] = [];
  (globalThis as unknown as { window: unknown }).window = {
    open: (url: string) => {
      opened.push(url);
      return null;
    },
  };
  await openExternal("https://example.com/a?b=1");
  assert.deepEqual(opened, ["https://example.com/a?b=1"]);
  await openExternal("javascript:alert(1)");
  await openExternal("file:///etc/passwd");
  assert.deepEqual(opened, ["https://example.com/a?b=1"]);
  await openExternal("mailto:a@b.com");
  assert.deepEqual(opened, ["https://example.com/a?b=1", "mailto:a@b.com"]);
});

test("chat markdown links and settings repo link route to external browser", () => {
  const chat = readFileSync(new URL("../screens/ChatScreen.tsx", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../screens/SettingsScreen.tsx", import.meta.url), "utf8");
  const markdown = readFileSync(new URL("./markdown.ts", import.meta.url), "utf8");
  assert.ok(chat.includes('target.closest("a")'));
  assert.ok(chat.includes("openExternal(href)"));
  assert.ok(chat.includes("onAuxClick={onTextClick}"));
  assert.ok(settings.includes('openExternal("https://github.com/mofanx/agent-hub")'));
  assert.ok(!settings.includes("window.open("));
  assert.ok(markdown.includes('target="_blank" rel="noopener noreferrer"'));
});
