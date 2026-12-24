import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";
import ts from "../../desktop/node_modules/typescript/lib/typescript.js";
import { stringsFor } from "../../desktop/src/hub/strings.js";
import { ErrorBoundary } from "../../desktop/src/components/ErrorBoundary.js";

const desktopSrc = path.resolve(import.meta.dirname, "../../desktop/src");

function listTsx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTsx(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

function keyPaths(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
    const at = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) return keyPaths(child, at);
    return [at];
  });
}

type ScanViolation = {
  file: string;
  line: number;
  column: number;
  kind: "jsx-text" | "placeholder" | "title" | "aria-label";
  text: string;
};

const KEYBOARD_RE = /^(?:(?:Ctrl|Cmd|Alt|Shift|Enter|Esc|Delete|Backspace|Tab)(?:\s*\+\s*|\s+)?)+[A-Z0-9/]?$/i;
const TECHNICAL_EXACT = new Set([
  "Agent Hub",
  "HUB_TOKEN",
  "agenthub://connect?u=…&t=…",
  "localhost",
  "Token",
]);
const TECHNICAL_WORDS = new Set([
  "AI", "API", "ACP", "CRC", "ID", "IPC", "JSON", "RPC", "URL", "URI", "WebSocket", "WS", "WSS",
  "Ctrl", "Cmd", "Alt", "Shift", "Enter", "Esc", "Delete", "Backspace", "Tab", "remote",
  "N", "K", "F", "Agent", "Skill", "Token",
]);

function normalizeVisibleText(raw: string): string {
  return raw
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos);/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeHardcodedCopy(raw: string): boolean {
  const text = normalizeVisibleText(raw);
  if (!text) return false;
  if (!/[A-Za-z\u4e00-\u9fff]/.test(text)) return false;
  if (TECHNICAL_EXACT.has(text) || KEYBOARD_RE.test(text) || /^Agent Hub(?:\s*[+×·•|])?$/.test(text)) return false;
  if (/^[\w.-]+(?:\/[\w.-]+)+$/.test(text) || /^\w+:\/\/\S+$/.test(text)) return false;
  if (/[\u4e00-\u9fff]/.test(text)) return true;
  const technical = new Set(Array.from(TECHNICAL_WORDS, (word) => word.toLowerCase()));
  const words = text.match(/[A-Za-z]+(?:'[a-z]+)?/g) ?? [];
  const significant = words.filter((word) => {
    if (technical.has(word.toLowerCase())) return false;
    if (/^[A-Z]{1,3}$/.test(word)) return false;
    return true;
  });
  return significant.length > 0;
}

function scanTsxSource(file: string, source: string): ScanViolation[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: ScanViolation[] = [];
  const add = (node: ts.Node, kind: ScanViolation["kind"], raw: string) => {
    if (!looksLikeHardcodedCopy(raw)) return;
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    violations.push({
      file,
      line: pos.line + 1,
      column: pos.character + 1,
      kind,
      text: normalizeVisibleText(raw),
    });
  };
  const scanExpression = (expr: ts.Expression, kind: ScanViolation["kind"]) => {
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      add(expr, kind, expr.text);
      return;
    }
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isNonNullExpression(expr)) {
      scanExpression(expr.expression, kind);
      return;
    }
    if (ts.isConditionalExpression(expr)) {
      scanExpression(expr.whenTrue, kind);
      scanExpression(expr.whenFalse, kind);
      return;
    }
    if (ts.isBinaryExpression(expr)) {
      const op = expr.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) scanExpression(expr.right, kind);
      else if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.PlusToken) {
        scanExpression(expr.left, kind);
        scanExpression(expr.right, kind);
      }
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      add(expr.head, kind, expr.head.text);
      for (const span of expr.templateSpans) {
        scanExpression(span.expression, kind);
        add(span.literal, kind, span.literal.text);
      }
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node, "jsx-text", node.getText(sf));
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      if ((name === "placeholder" || name === "title" || name === "aria-label") && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) add(node.initializer, name, node.initializer.text);
        else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) scanExpression(node.initializer.expression, name);
      }
    }
    if (ts.isJsxExpression(node) && node.expression && !(node.parent && ts.isJsxAttribute(node.parent))) {
      scanExpression(node.expression, "jsx-text");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

function scanFixture(source: string): ScanViolation[] {
  return scanTsxSource("fixture.tsx", source);
}

function declaredStringKeys(): Set<string> {
  const file = path.join(desktopSrc, "hub", "strings.ts");
  const source = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const keys = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === "Strings") {
      for (const member of node.members) {
        if (ts.isPropertySignature(member) && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) {
          keys.add(member.name.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

function undeclaredStringReferences(file: string, source: string, declared: ReadonlySet<string>): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const missing = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "S" && !declared.has(node.name.text)) {
      missing.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...missing].sort();
}

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

test("zh/en dictionaries expose exactly the same nested keys and non-empty string leaves", () => {
  const zh = stringsFor("zh") as unknown as Record<string, unknown>;
  const en = stringsFor("en") as unknown as Record<string, unknown>;
  assert.deepEqual(keyPaths(zh).sort(), keyPaths(en).sort());
  for (const dict of [zh, en]) {
    for (const key of keyPaths(dict)) {
      const value = key.split(".").reduce<unknown>((acc, part) => (acc as Record<string, unknown>)[part], dict);
      if (typeof value === "string") assert.notEqual(value.trim(), "", `empty copy at ${key}`);
    }
  }
});

test("zh/en copy preserves placeholder types, order and multiplicity for sequential replacement", () => {
  const lookup = (dict: unknown, key: string) =>
    key.split(".").reduce<unknown>((value, part) => (value as Record<string, unknown>)[part], dict);
  const placeholders = (value: unknown) => typeof value === "string" ? value.match(/%[sd]/g) ?? [] : [];
  const zh = stringsFor("zh");
  const en = stringsFor("en");
  for (const key of keyPaths(zh)) {
    assert.deepEqual(placeholders(lookup(en, key)), placeholders(lookup(zh, key)), key);
  }
});

test("tsx scanner itself detects hardcoded copy and ignores technical/protocol/shortcut text", () => {
  const bad = scanFixture(`
    export function Bad() {
      return <div title="Search sessions" aria-label="关闭面板" placeholder="Type a message">Retry connection</div>;
    }
  `);
  assert.deepEqual(bad.map((v) => v.kind).sort(), ["aria-label", "jsx-text", "placeholder", "title"].sort());
  const good = scanFixture(`
    export function Good() {
      return <div title="Ctrl+K" placeholder="HUB_TOKEN">Agent Hub +<kbd>Esc</kbd></div>;
    }
  `);
  assert.deepEqual(good, []);
});

test("adversarial i18n: expression strings and one-word button labels must not bypass the scan", () => {
  const bad = scanFixture(`
    const Fixture = ({failed}) => <>
      <button aria-label={"Dismiss this error"}>{failed ? "Retry connection" : "Open settings"}</button>
      <button>Dismiss</button>
      <button>RETRY</button>
      <kbd>Esc</kbd>
      <code>ACP</code>
    </>;
  `);
  assert.deepEqual(bad.map((v) => v.text).sort(), [
    "Dismiss", "Dismiss this error", "Open settings", "RETRY", "Retry connection",
  ]);
});

test("adversarial i18n: ad-hoc optional string keys cannot bypass the central Strings contract", () => {
  const missing = undeclaredStringReferences("fixture.tsx", `
    const S: Strings & { draftStorageFailed?: string } = stringsFor(lang);
    export const Fixture = () => <p>{S.draftStorageFailed ?? "Draft save failed"}</p>;
  `, new Set(["loadingDots"]));
  assert.deepEqual(missing, ["draftStorageFailed"]);
});

test("desktop S copy references are declared in the central Strings interface", () => {
  const declared = declaredStringKeys();
  const violations = listSources(desktopSrc).flatMap((file) =>
    undeclaredStringReferences(file, readFileSync(file, "utf8"), declared)
      .map((key) => `${path.relative(desktopSrc, file)}: S.${key}`));
  assert.deepEqual(violations, []);
});

test("lazy routes recreate rejected imports per mount and background chat prefetch stays silent", () => {
  const source = readFileSync(path.join(desktopSrc, "App.tsx"), "utf8");
  assert.match(source, /function lazyWithRetry/);
  assert.match(source, /let Lazy = lazy\(loader\)/, "an in-flight generation must stay stable across suspense retries");
  assert.match(source, /resetLazyRetries[\s\S]*Lazy = lazy\(loader\)/, "ErrorBoundary retry must replace the rejected React.lazy generation");
  assert.match(source, /onReset=\{\(\) => \{[\s\S]*resetLazyRetries\(\)/, "ErrorBoundary reset must recreate rejected lazy imports before rendering the home screen");
  assert.match(source, /loadChatScreen\(\)\.catch\(\(err\) => console\.debug/, "background prefetch failure must be caught and debug-only");
  assert.doesNotMatch(source, /void import\(["']\.\/screens\/ChatScreen["']\)/, "background prefetch must not leave an unhandled dynamic-import rejection");
});

test("desktop tsx files do not hardcode user-visible copy in JSX text or labelling attributes", () => {
  const violations = listTsx(desktopSrc).flatMap((file) => scanTsxSource(file, readFileSync(file, "utf8")));
  assert.deepEqual(
    violations.map((v) => `${path.relative(desktopSrc, v.file)}:${v.line}:${v.column} ${v.kind} ${v.text}`),
    [],
  );
});

type RenderedNode = {
  type?: unknown;
  props?: {
    children?: unknown;
    className?: string;
    role?: string;
    onClick?: () => void;
  };
};

function isRenderedNode(value: unknown): value is RenderedNode {
  return !!value && typeof value === "object" && "props" in value;
}

function collectText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (isRenderedNode(node)) return collectText(node.props?.children);
  return "";
}

function collectButtons(node: unknown, out: RenderedNode[] = []): RenderedNode[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collectButtons(child, out));
  } else if (isRenderedNode(node)) {
    if (node.type === "button") out.push(node);
    collectButtons(node.props?.children, out);
  }
  return out;
}

test("ErrorBoundary derives fallback state, renders recoverable copy and resets on retry", () => {
  const copy = {
    title: "Something went wrong",
    description: "The interface hit an unexpected error.",
    retry: "Retry",
    reload: "Reload",
  };
  const boundary = new ErrorBoundary({ copy, children: null });
  const error = new Error("boom");
  boundary.state = ErrorBoundary.getDerivedStateFromError(error);
  const rendered = boundary.render() as unknown;
  const text = collectText(rendered);
  assert.match(text, /Something went wrong/);
  assert.match(text, /unexpected error/);
  const root = rendered as RenderedNode;
  assert.equal(root.props?.role, "alert");
  const buttons = collectButtons(rendered);
  assert.equal(buttons.length, 2);
  assert.match(collectText(buttons[0]), /Retry/);
  assert.match(collectText(buttons[1]), /Reload/);
  (boundary as unknown as { setState: (next: unknown) => void }).setState = (next: unknown) => {
    boundary.state = { ...boundary.state, ...(next as object) };
  };
  buttons[0]!.props!.onClick!();
  assert.equal(boundary.state.error, null);
});

test("App composes ErrorBoundary at the top level and main registers global error fallbacks", () => {
  const appSource = readFileSync(path.join(desktopSrc, "App.tsx"), "utf8");
  const mainSource = readFileSync(path.join(desktopSrc, "main.tsx"), "utf8");
  assert.match(appSource, /<ErrorBoundary[\s>]/);
  assert.match(mainSource, /unhandledrejection/);
  assert.match(mainSource, /addEventListener\(\s*["']error["']/);
});


test("ErrorBoundary treats falsy thrown values as errors instead of rendering children again", () => {
  const copy = {
    title: "Something went wrong",
    description: "The interface hit an unexpected error.",
    retry: "Retry",
    reload: "Reload",
  };
  for (const thrown of [null, undefined, 0, false]) {
    const boundary = new ErrorBoundary({ copy, children: "child content" });
    boundary.state = ErrorBoundary.getDerivedStateFromError(thrown as never);
    const rendered = boundary.render() as RenderedNode;
    assert.equal(rendered?.props?.className, "error-boundary", `throw ${String(thrown)} must show fallback`);
    assert.match(collectText(rendered), /Something went wrong/);
  }
});

test("global error fallback formats null-prototype and throwing objects without itself throwing", async () => {
  const mod = await import("../../desktop/src/components/errorText.js").catch(() => null);
  assert.ok(mod?.describeUnknownError, "describeUnknownError helper missing");
  const nullPrototype = Object.create(null);
  assert.doesNotThrow(() => mod.describeUnknownError(nullPrototype));
  assert.notEqual(mod.describeUnknownError(nullPrototype), "");
  const throwing = {
    get message() { throw new Error("getter boom"); },
    toJSON() { throw new Error("json boom"); },
  };
  assert.doesNotThrow(() => mod.describeUnknownError(throwing));
  assert.notEqual(mod.describeUnknownError(throwing), "");
});

test("Sidebar is memoized and uses narrow store selectors instead of whole-store subscriptions", () => {
  const source = readFileSync(path.join(desktopSrc, "components/Sidebar.tsx"), "utf8");
  assert.match(source, /export const Sidebar = memo\(/);
  assert.doesNotMatch(source, /useHubStore\(\)/);
  assert.match(source, /useHubStore\(\(s\) => s\.sessions\)/);
});

test("modal dialogs expose an Escape close path", () => {
  for (const file of ["SessionDialog.tsx", "RoomDialog.tsx", "FilterSheet.tsx"]) {
    const source = readFileSync(path.join(desktopSrc, "screens/dialogs", file), "utf8");
    assert.match(source, /useEscapeClose\(onClose\)/, file);
  }
});

test("connection status bar is state-driven and exposes manual reconnect", () => {
  const source = readFileSync(path.join(desktopSrc, "components/ConnectionStatusBar.tsx"), "utf8");
  assert.match(source, /useHubStore\(\(s\) => s\.connectionState\)/);
  assert.match(source, /role="status"/);
  assert.match(source, /S\.manualReconnect/);
  assert.match(source, /connReconnecting/);
});


test("manual recovery retry stays visible while retrying and restores an error entry on failure", () => {
  const source = readFileSync(path.join(desktopSrc, "components/ConnectionStatusBar.tsx"), "utf8");
  assert.match(source, /manualRetrying|retryingRecovery/, "retry in-progress state missing");
  assert.match(source, /reconnectRecovery\(\)\.catch|void reconnectRecovery\(\)\s*\.catch/, "retry failure is not handled");
  assert.match(source, /connectError:\s*S\.recoveryFailed|connectError:\s*stringsFor/, "failure does not restore visible connectError");
});

test("editing a hub profile removes the replaced profile only after recovery/authentication succeeds", () => {
  const source = readFileSync(path.join(desktopSrc, "screens/HubConfigScreen.tsx"), "utf8");
  assert.match(source, /state\.deliveryReady/, "profile replacement is not gated on authenticated recovery");
  assert.doesNotMatch(source, /!state\.connecting\s*&&\s*state\.currentProfile/, "websocket open must not count as authenticated success");
});


test("editing the same hub address keeps a rollback copy of the previous profile until authentication succeeds", () => {
  const source = readFileSync(path.join(desktopSrc, "screens/HubConfigScreen.tsx"), "utf8");
  assert.match(source, /previousProfile|restorePreviousProfile|rollback/, "previous profile snapshot/rollback missing");
  assert.match(source, /persistConfig\(\)/, "rollback is not persisted");
});

test("dialog Escape handling is capture-phase, topmost-only and stops downstream key handlers", () => {
  const source = readFileSync(path.join(desktopSrc, "screens/dialogs/useEscapeClose.ts"), "utf8");
  assert.match(source, /addEventListener\(["']keydown["'][\s\S]*true\)/, "Escape handler must run in capture phase");
  assert.match(source, /stopImmediatePropagation|stopPropagation/, "handled Escape must stop downstream handlers");
  assert.match(source, /stack|topmost|at\(-1\)/, "only the topmost dialog should close");
});

test("sidebar global shortcuts ignore IME composition and editable targets", () => {
  const sidebar = readFileSync(path.join(desktopSrc, "components/Sidebar.tsx"), "utf8");
  const a11y = readFileSync(path.join(desktopSrc, "components/a11y.ts"), "utf8");
  assert.match(sidebar, /isComposing|keyCode\s*===\s*229/, "IME composition guard missing");
  assert.match(a11y + sidebar, /isEditableTarget|closest\([^\n]*input/, "editable-target guard missing");
});

test("hub connection indicator follows connectionState/linkDown rather than a mutable client object", () => {
  const source = readFileSync(path.join(desktopSrc, "components/Sidebar.tsx"), "utf8");
  assert.match(source, /useHubStore\(\(s\) => s\.connectionState\)/);
  assert.match(source, /connectionState\s*===\s*["']open["'][\s\S]*(?:linkDown|isConnected)/);
});

test("ErrorBoundary/global formatter tolerate throwing Error property getters", async () => {
  const mod = await import("../../desktop/src/components/errorText.js");
  const err = new Error("safe");
  Object.defineProperty(err, "message", { get() { throw new Error("message getter boom"); } });
  Object.defineProperty(err, "name", { get() { throw new Error("name getter boom"); } });
  Object.defineProperty(err, "stack", { get() { throw new Error("stack getter boom"); } });
  assert.doesNotThrow(() => mod.describeUnknownError(err));
  assert.notEqual(mod.describeUnknownError(err), "");
  const boundarySource = readFileSync(path.join(desktopSrc, "components/ErrorBoundary.tsx"), "utf8");
  assert.match(boundarySource, /describeUnknownError/, "ErrorBoundary must not pass getter-hostile raw errors to logging/fallback paths");
});

test("dialog Escape handling ignores IME composition without consuming the event", () => {
  const source = readFileSync(path.join(desktopSrc, "screens/dialogs/useEscapeClose.ts"), "utf8");
  const guard = source.indexOf("isComposing");
  assert.notEqual(guard, -1, "Escape handler must check event.isComposing");
  assert.ok(guard < source.indexOf("preventDefault"), "IME guard must run before preventDefault/stopPropagation");
  assert.match(source, /keyCode\s*===\s*229/, "Escape handler must also check keyCode 229");
});

test("connection retry stays visible after dismissing the error while delivery is still incomplete", () => {
  const source = readFileSync(path.join(desktopSrc, "components/ConnectionStatusBar.tsx"), "utf8");
  assert.match(source, /useHubStore\(\(s\) => s\.deliveryReady\)/, "status bar must subscribe to deliveryReady");
  assert.match(source, /connectionState\s*===\s*["']open["'][\s\S]{0,120}deliveryReady[\s\S]{0,120}return null/, "open socket alone must not hide the retry entry before deliveryReady");
});

test("profile editing is transactional in memory/persistence and rollback is non-reentrant", () => {
  const source = readFileSync(path.join(desktopSrc, "screens/HubConfigScreen.tsx"), "utf8");
  assert.match(source, /attemptClient/, "profile transaction must bind success/failure to the attempted client");
  assert.match(source, /restoring|rollbackInProgress/, "profile rollback must have a non-reentrant guard");
  assert.match(source, /commitNewProfile|commitAuthenticatedProfile/, "authenticated success must explicitly commit the new profile");
  assert.match(source, /persistConfig\(\)/, "both rollback and authenticated commit must be persisted");
});

test("unauthenticated candidate profiles are neither persisted nor auto-reconnected", () => {
  const source = readFileSync(path.join(desktopSrc, "hub/store.ts"), "utf8");
  const openCallback = source.slice(source.indexOf("client.connect("), source.indexOf("disconnect: () =>", source.indexOf("client.connect(")));
  const recoveryAt = openCallback.indexOf("await get().reconnectRecovery()");
  const saveAt = openCallback.indexOf("get().saveProfileAndConnect(address, token, name, publicToken)");
  assert.ok(recoveryAt >= 0 && saveAt > recoveryAt, "profile must be committed only after reconnectRecovery/authentication succeeds");
  assert.match(source, /authenticated|persistedProfile|profiles\.some/, "auto-reconnect gate must know the last authenticated profile snapshot");
  assert.match(source, /client\.disconnect\(\)/, "unauthenticated candidate reconnect must stop instead of retrying candidate credentials");
});

test("repeated wrong-token saves each roll back to the authenticated snapshot and success commits only at deliveryReady", () => {
  const source = readFileSync(path.join(desktopSrc, "screens/HubConfigScreen.tsx"), "utf8");
  assert.match(source, /initialProfiles/, "each edit attempt must snapshot the latest authenticated profiles");
  assert.match(source, /attemptClient/, "every retry/save attempt must be bound to its own client attempt");
  assert.match(source, /state\.deliveryReady/, "only deliveryReady may commit a candidate");
  assert.match(source, /state\.connectError/, "every authentication failure must rollback that attempt");
});

const requireDesktop = createRequire(new URL("../../desktop/package.json", import.meta.url));
const esbuild = createRequire(createRequire(import.meta.url).resolve("tsx/package.json"))("esbuild");
let storeBundle: Promise<string> | undefined;
function desktopStoreBundle(): Promise<string> {
  if (!storeBundle) storeBundle = esbuild.build({
    entryPoints: [path.join(desktopSrc, "hub/store.ts")], bundle: true, write: false, format: "cjs",
    platform: "node", external: ["zustand"], logLevel: "silent",
    plugins: [{
      name: "native-bridge",
      setup(build: never) {
        (build as { onResolve: (x: unknown, y: unknown) => void; onLoad: (x: unknown, y: unknown) => void })
          .onResolve({ filter: /^\.\/commands$/ }, () => ({ path: "native", namespace: "test" }));
        (build as { onLoad: (x: unknown, y: unknown) => void }).onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents: `
            export const loadConfig = async () => globalThis.native.load();
            export const saveConfig = async (s) => globalThis.native.save(s);
            export const setTrayTooltip = async () => {};
            export const setTrayMenu = async () => {};
            export const showNotification = async () => {};
            export const isNotificationPermissionGranted = async () => true;
            export const requestPermission = async () => "granted";
            export const requestNotificationPermission = async () => "granted";
          `,
        }));
      },
    }],
  }).then((result: { outputFiles: { text: string }[] }) => result.outputFiles[0]!.text);
  return storeBundle as Promise<string>;
}

async function settleUntil(check: () => unknown, message = "condition did not settle") {
  for (let i = 0; i < 240; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(check(), message);
}

test("behavioral profile auth: repeated wrong tokens never persist, candidate never auto-reconnects, correct token commits", async (t) => {
  type Obj = Record<string, unknown>;
  const sockets: Obj[] = [];
  const calls: Obj[] = [];
  const oldProfile = { name: "Original", address: "ws://auth.fixture", token: "old-token" };
  let savedConfig = JSON.stringify({ lang: "en", profiles: [oldProfile] });
  class Socket {
    static OPEN = 1;
    readyState = 0;
    onopen?: () => void;
    onclose?: () => void;
    onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    recoveryCalls = 0;
    token: string;
    constructor(public url: string) {
      this.token = new URL(url).searchParams.get("token") ?? "";
      sockets.push(this as unknown as Obj);
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.onopen?.();
      });
    }
    send(text: string) {
      const req = JSON.parse(text) as Obj & { id?: number; method?: string };
      calls.push(req);
      if (req.method === "agent.info") this.recoveryCalls++;
      if (this.token !== "good-token" || typeof req.id !== "number") return;
      const result =
        req.method === "agent.info" ? { hubId: "fixture-hub", deliveryProtocol: 1, maxReplayAgeMs: 86400000, agents: [] } :
        req.method === "session.list" ? { sessions: [] } :
        req.method === "room.list" ? { rooms: [] } :
        req.method === "mission.list" ? { missions: [] } :
        req.method === "decision.list" ? { decisions: [] } :
        req.method === "client.subscribe" ? {} : {};
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ id: req.id, result }) }));
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.();
    }
  }
  const backing = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => { backing.set(key, String(value)); },
    removeItem: (key: string) => { backing.delete(key); },
    clear: () => backing.clear(),
    key: () => null,
    get length() { return backing.size; },
  };
  const mod = { exports: {} as Obj };
  vm.runInNewContext(await desktopStoreBundle(), {
    module: mod, exports: mod.exports, require: requireDesktop, console,
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    WebSocket: Socket, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array,
    URL, atob, btoa, escape, Blob,
    native: { load: () => savedConfig, save: (raw: string) => { savedConfig = raw; } },
    localStorage,
    document: { documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: {} } },
    window: { matchMedia: () => ({ matches: false }), addEventListener() {},
      setTimeout, clearTimeout, setInterval, clearInterval, localStorage },
  });
  const store = mod.exports.useHubStore as { getState: () => Record<string, any>; setState: (next: Record<string, unknown>) => void };
  t.after(() => store.getState().disconnect?.());
  await store.getState().loadConfigFromDisk();
  const probe = () => ({
    memory: Array.from(store.getState().profiles as Obj[], (p) => p.token),
    saved: Array.from((JSON.parse(savedConfig) as Obj).profiles as Obj[], (p) => p.token),
  });
  assert.deepEqual(probe(), { memory: ["old-token"], saved: ["old-token"] });

  const wrongAttempt = async (token: string) => {
    const before = sockets.length;
    store.getState().connect(oldProfile.address, token, oldProfile.name);
    await settleUntil(() => (sockets[before] as Obj | undefined)?.recoveryCalls, "wrong attempt did not reach recovery");
    assert.deepEqual(probe(), { memory: ["old-token"], saved: ["old-token"] });
    (sockets[before] as unknown as Socket).close();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(probe(), { memory: ["old-token"], saved: ["old-token"] });
  };
  await wrongAttempt("wrong-token-1");
  await new Promise((resolve) => setTimeout(resolve, 850));
  assert.equal(sockets.length, 1, "unauthenticated candidate must not auto-reconnect");
  await wrongAttempt("wrong-token-2");
  await new Promise((resolve) => setTimeout(resolve, 850));
  assert.equal(sockets.length, 2, "second failed candidate must not auto-reconnect either");
  assert.deepEqual(probe(), { memory: ["old-token"], saved: ["old-token"] });

  store.getState().connect(oldProfile.address, "good-token", oldProfile.name);
  await settleUntil(() => store.getState().deliveryReady, "correct token did not become deliveryReady");
  await settleUntil(() => store.getState().profiles[0]?.token === "good-token", "correct token was not committed");
  assert.deepEqual(probe(), { memory: ["good-token"], saved: ["good-token"] });
});

test("destructive actions in owned screens require confirmation", () => {
  const sidebar = readFileSync(path.join(desktopSrc, "components/Sidebar.tsx"), "utf8");
  const settings = readFileSync(path.join(desktopSrc, "screens/SettingsScreen.tsx"), "utf8");
  const schedule = readFileSync(path.join(desktopSrc, "screens/ScheduleScreen.tsx"), "utf8");
  const hubConfig = readFileSync(path.join(desktopSrc, "screens/HubConfigScreen.tsx"), "utf8");
  for (const [name, source] of Object.entries({ sidebar, settings, schedule, hubConfig })) {
    assert.match(source, /confirmDeleteNamedFmt|confirmClearLogs/, name);
  }
});
