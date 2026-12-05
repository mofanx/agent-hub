import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { useHubStore } from "./hub/store";
import { stringsFor } from "./hub/strings";
import { describeUnknownError } from "./components/errorText";
import "@fontsource-variable/inter";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/chat.css";
import "./styles/screens.css";

function installGlobalErrorFallback() {
  const marker = "__agentHubGlobalErrorFallback";
  const host = window as unknown as Record<string, unknown>;
  if (host[marker]) return;
  host[marker] = true;

  let toast: HTMLDivElement | null = null;
  let timer: number | undefined;

  const hide = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    toast?.remove();
    toast = null;
  };

  const show = (detail: unknown) => {
    const configured = useHubStore.getState().lang;
    const lang = configured || (navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en");
    const S = stringsFor(lang);
    const raw = describeUnknownError(detail, S.errorLabel);
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "global-error-toast";
      toast.setAttribute("role", "status");
      const text = document.createElement("span");
      text.className = "global-error-text";
      const close = document.createElement("button");
      close.type = "button";
      close.className = "global-error-close";
      close.addEventListener("click", hide);
      toast.replaceChildren(text, close);
      document.body.appendChild(toast);
    }
    const text = toast.querySelector(".global-error-text");
    const close = toast.querySelector(".global-error-close");
    if (text) text.textContent = S.globalErrorNoticeFmt.replace("%s", raw.slice(0, 180) || S.errorLabel);
    if (close) close.textContent = S.close;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(hide, 8000);
  };

  window.addEventListener("error", (event) => {
    console.error("unhandled window error", event.error ?? event.message);
    show(event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    console.error("unhandled promise rejection", event.reason);
    show(event.reason);
  });
}

installGlobalErrorFallback();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
