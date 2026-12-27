import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildAgentDefs, capsForType } from "./agent-defs.js";

test("goose 后端默认走 goose acp，静态能力表基于实测证据", () => {
  const defs = buildAgentDefs({});
  assert.deepEqual(defs.goose, { bin: "goose", args: ["acp"] });
  assert.deepEqual(capsForType("goose"), {
    image: true,
    embeddedContext: true,
    resume: true,
    configOptions: true,
    toolCall: true,
    close: true,
    auth: "agentAuth",
  });
});

test("setSessionModel：空模型不下发，避免覆盖后端上报的当前模型", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("function setSessionModel("), src.indexOf("const DEVIN_DEFAULT_CONFIG"));
  assert.match(fn, /if \(!model\) return Promise\.resolve\(\);/);
});
