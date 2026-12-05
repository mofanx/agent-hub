const safeStringProperty = (value: object, key: "message" | "name" | "stack"): string | undefined => {
  try {
    const property = Reflect.get(value, key);
    return typeof property === "string" && property ? property : undefined;
  } catch {
    return undefined;
  }
};

export function describeUnknownError(detail: unknown, fallback = "Unknown error"): string {
  if (detail instanceof Error) return safeStringProperty(detail, "message") ?? safeStringProperty(detail, "name") ?? fallback;
  if (typeof detail === "string") return detail;
  if (detail === null) return "null";
  if (detail === undefined) return "undefined";
  if (typeof detail === "number" || typeof detail === "boolean" || typeof detail === "bigint" || typeof detail === "symbol") {
    try { return String(detail); } catch { return fallback; }
  }
  const message = safeStringProperty(detail as object, "message");
  if (message) return message;
  try {
    const json = JSON.stringify(detail);
    if (typeof json === "string" && json) return json;
  } catch {}
  try {
    const tag = Object.prototype.toString.call(detail);
    return tag || fallback;
  } catch {
    return fallback;
  }
}
