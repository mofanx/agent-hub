/**
 * 会话历史读路径基准（可复现前后对比）：30 会话 × 3000 条。
 *   npx tsx scripts/history-perf.ts            # 跑基准
 *   npx tsx scripts/history-perf.ts --seed     # 只造数并保留（配合老版本对照）
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/store.js";

const SESSIONS = 30;
const N = 3000;
const BASE_AT = 1_700_000_000_000;

const seedDir = process.env.BENCH_DIR ?? path.join(os.tmpdir(), "ah-history-perf");
if (!fs.existsSync(seedDir)) {
  const store = new Store(seedDir);
  for (let s = 0; s < SESSIONS; s++) {
    for (let i = 0; i < N; i++) {
      store.append("session", `s${s}`, {
        at: BASE_AT + i * 1000,
        kind: i % 2 ? "assistant" : "user",
        author: "a",
        text: "x".repeat(200) + i,
      });
    }
  }
  store.close();
  if (process.argv.includes("--seed")) {
    console.log("seeded:", seedDir);
    process.exit(0);
  }
}

let t = process.hrtime.bigint();
const store = new Store(seedDir);
console.log("open(store ctor) ms".padEnd(32), (Number(process.hrtime.bigint() - t) / 1e6).toFixed(2));

const bench = (name: string, fn: () => unknown) => {
  let best = Infinity;
  for (let r = 0; r < 7; r++) {
    const t0 = process.hrtime.bigint();
    fn();
    best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  console.log(name.padEnd(32), best.toFixed(2), "ms");
};

bench("open session read200+hasMore", () => {
  for (let s = 0; s < SESSIONS; s++) {
    const e = store.read("session", `s${s}`, 200);
    store.hasMoreBefore("session", `s${s}`, e[0]!.at, e[0]!.id);
  }
});
bench("tail probe read(1) x30", () => {
  for (let s = 0; s < SESSIONS; s++) store.read("session", `s${s}`, 1);
});
bench("poll sinceId tail-40 x30", () => {
  for (let s = 0; s < SESSIONS; s++) store.readSinceId("session", `s${s}`, N - 40, BASE_AT + (N - 40) * 1000);
});
bench("poll afterId tail-40 x30", () => {
  for (let s = 0; s < SESSIONS; s++) store.readAfterId("session", `s${s}`, N - 40);
});
bench("lastUserEntryId x30", () => {
  for (let s = 0; s < SESSIONS; s++) store.lastUserEntryId("session", `s${s}`);
});
bench("hasHistory x30", () => {
  for (let s = 0; s < SESSIONS; s++) store.hasHistory("session", `s${s}`);
});
store.close();
