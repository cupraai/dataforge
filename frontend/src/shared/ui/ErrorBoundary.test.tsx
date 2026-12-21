import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ErrorBoundary } from "./ErrorBoundary";

function Boom({ explode }: { explode: boolean }) {
  if (explode) throw new Error("Render crash");
  return <p>Healthy view</p>;
}

describe("ErrorBoundary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders children when nothing throws", () => {
    render(
      <ErrorBoundary>
        <Boom explode={false} />
      </ErrorBoundary>,
    );

    expect(screen.getByText("Healthy view")).toBeInTheDocument();
  });

  it("catches render errors and recovers through onReset", async () => {
    const user = userEvent.setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onReset = vi.fn<() => void>();

    let shouldExplode = true;
    function Controlled() {
      return <Boom explode={shouldExplode} />;
    }

    const { rerender } = render(
      <ErrorBoundary
        title="The editor ran into an error"
        resetLabel="Back to gallery"
        onReset={() => {
          shouldExplode = false;
          onReset();
        }}
      >
        <Controlled />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("The editor ran into an error");
    expect(alert).toHaveTextContent("Render crash");
    expect(screen.getByRole("button", { name: "Reload page" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    rerender(
      <ErrorBoundary
        title="The editor ran into an error"
        resetLabel="Back to gallery"
        onReset={onReset}
      >
        <Controlled />
      </ErrorBoundary>,
    );

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Healthy view")).toBeInTheDocument();
  });
});
