import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { LossGraph } from "./LossGraph";

const points = [
  { step: 100, loss: 0.3 },
  { step: 200, loss: 0.2 },
  { step: 300, loss: 0.12345 },
];

describe("LossGraph", () => {
  it("draws nothing for fewer than two points", () => {
    const { container } = render(<LossGraph points={points.slice(0, 1)} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("names the steps it covers and its lowest loss", () => {
    render(<LossGraph points={points} />);

    expect(
      screen.getByRole("img", {
        name: "Loss from step 100 to step 300, lowest 0.1235 at step 300",
      }),
    ).toBeInTheDocument();
  });

  it("marks the lowest loss", () => {
    const { container } = render(
      <LossGraph
        points={[
          { step: 100, loss: 0.3 },
          { step: 200, loss: 0.1 },
          { step: 300, loss: 0.2 },
        ]}
      />,
    );

    expect(container.querySelector(".loss-graph__lowest")).toHaveStyle({ left: "50%" });
  });

  it("reads out the point under the pointer until it leaves", () => {
    const { container } = render(<LossGraph points={points} />);
    const plot = screen.getByRole("img");
    vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 40));

    fireEvent.pointerMove(plot, { clientX: 290 });

    expect(container.querySelector(".loss-graph__readout")).toHaveTextContent("Step 3000.1235");
    expect(container.querySelector(".loss-graph__marker")).toHaveStyle({ left: "100%" });
    expect(container.querySelector(".loss-graph__readout")).toHaveClass(
      "loss-graph__readout--start",
    );

    fireEvent.pointerLeave(plot);

    expect(container.querySelector(".loss-graph__readout")).not.toBeInTheDocument();
  });
});
