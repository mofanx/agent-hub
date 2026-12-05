import type { KeyboardEvent } from "react";

export function activateOnKeyboard(event: KeyboardEvent<HTMLElement>, action: () => void) {
  const target = event.target as HTMLElement | null;
  if (target?.closest("button,input,textarea,select,a")) return;
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  action();
}

export function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement &&
    !!target.closest("input,textarea,select,[contenteditable]:not([contenteditable=\"false\"])");
}
