import { useEffect, useState } from "react";
import type { SessionConfigOption, SessionConfigScalar } from "../hub/types";
import type { Strings } from "../hub/strings";

export function SessionConfigControl({ opt, S, onChange }: {
  opt: SessionConfigOption;
  S: Strings;
  onChange(value: SessionConfigScalar): void;
}) {
  const label = opt.id === "mode" ? S.sessionOptionMode
    : opt.id === "thought_level" ? S.sessionOptionThinking
    : opt.id === "speed" ? S.sessionOptionSpeed
    : opt.name;
  const type = opt.type || ((opt.options ?? []).length ? "select" : typeof opt.currentValue === "boolean" ? "boolean" : "string");
  const numeric = type === "number" || type === "integer";
  const [draft, setDraft] = useState(String(opt.currentValue ?? ""));
  useEffect(() => setDraft(String(opt.currentValue ?? "")), [opt.id, opt.currentValue]);

  if (type === "boolean") {
    return (
      <input
        type="checkbox"
        className="model-quick-checkbox"
        checked={opt.currentValue === true || opt.currentValue === "true"}
        aria-label={label}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
    );
  }
  if ((opt.options ?? []).length > 0) {
    return (
      <select
        className="model-quick-select"
        value={String(opt.currentValue ?? "")}
        aria-label={label}
        onChange={(e) => onChange(e.currentTarget.value)}
      >
        {(opt.options ?? []).map((item) => (
          <option key={item.value} value={item.value} title={item.description ?? item.value}>
            {item.name || item.value}
          </option>
        ))}
      </select>
    );
  }

  const valid = !numeric || draft.trim() === "" || Number.isFinite(Number(draft));
  const commit = () => {
    if (!valid) return;
    if (draft.trim() === "") {
      setDraft(String(opt.currentValue ?? ""));
      return;
    }
    if (draft === String(opt.currentValue ?? "")) return;
    onChange(numeric ? Number(draft) : draft);
  };
  return (
    <span className="model-config-input-wrap">
      <input
        type={numeric ? "number" : "text"}
        step={numeric ? "any" : undefined}
        className="model-config-input"
        value={draft}
        aria-label={label}
        aria-invalid={!valid}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
      />
      <button
        type="button"
        className="model-chip"
        disabled={!valid || draft === String(opt.currentValue ?? "")}
        onClick={commit}
      >
        {S.configApply}
      </button>
    </span>
  );
}
