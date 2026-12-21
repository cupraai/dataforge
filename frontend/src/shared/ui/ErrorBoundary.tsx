import { Component, type ErrorInfo, type ReactNode } from "react";
import { iconArrowLeft, iconCircleAlert, iconRefresh } from "@/shared/icons";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";

interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  description?: string;
  resetLabel?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render errors so a faulty view offers recovery instead of a blank tab. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI render error:", error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const {
      title = "Something went wrong",
      description = "DataForge ran into an unexpected display error. Your files on disk are safe.",
      resetLabel,
      onReset,
    } = this.props;
    const detail = error.message.trim();

    return (
      <div className="error-boundary">
        <EmptyState
          icon={iconCircleAlert}
          title={title}
          description={description}
          variant="error"
          role="alert"
          action={
            <div className="error-boundary__actions">
              {onReset && (
                <Button icon={iconArrowLeft} variant="primary" size="sm" onClick={this.handleReset}>
                  {resetLabel ?? "Try again"}
                </Button>
              )}
              <Button
                icon={iconRefresh}
                variant={onReset ? "secondary" : "primary"}
                size="sm"
                onClick={() => window.location.reload()}
              >
                Reload page
              </Button>
            </div>
          }
        >
          {detail && <p className="error-boundary__detail">{detail}</p>}
        </EmptyState>
      </div>
    );
  }
}
