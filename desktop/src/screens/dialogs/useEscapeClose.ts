import { useEffect, useRef } from "react";

const escapeStack: Array<() => void> = [];

const onDocumentKeyDown = (event: KeyboardEvent) => {
  if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
  const topmost = escapeStack[escapeStack.length - 1];
  if (!topmost) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  topmost();
};

export function useEscapeClose(onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const entry = () => closeRef.current();
    escapeStack.push(entry);
    if (escapeStack.length === 1) document.addEventListener("keydown", onDocumentKeyDown, true);
    return () => {
      const index = escapeStack.indexOf(entry);
      if (index >= 0) escapeStack.splice(index, 1);
      if (escapeStack.length === 0) document.removeEventListener("keydown", onDocumentKeyDown, true);
    };
  }, []);
}
