import React, { Component, type ErrorInfo, type ReactNode } from "react";
import { describeUnknownError } from "./errorText.js";

export interface ErrorBoundaryCopy {
  title: string;
  description: string;
  retry: string;
  reload: string;
}

interface ErrorBoundaryProps {
  copy: ErrorBoundaryCopy;
  children: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: unknown;
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, hasError: false };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error, hasError: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("desktop render error", describeUnknownError(error), info.componentStack);
  }

  private retry = () => {
    this.props.onReset?.();
    this.setState({ error: null, hasError: false });
  };

  private reload = () => {
    if (typeof window !== "undefined") window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const { copy } = this.props;
      return React.createElement(
        "div",
        { className: "error-boundary", role: "alert" },
        React.createElement(
          "div",
          { className: "error-boundary-card" },
          React.createElement("h1", null, copy.title),
          React.createElement("p", null, copy.description),
          React.createElement(
            "div",
            { className: "error-boundary-actions" },
            React.createElement("button", { className: "primary", onClick: this.retry }, copy.retry),
            React.createElement("button", { className: "secondary", onClick: this.reload }, copy.reload),
          ),
        ),
      );
    }
    return this.props.children;
  }
}
