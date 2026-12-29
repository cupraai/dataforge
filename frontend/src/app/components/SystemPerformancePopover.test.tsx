import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SystemSpecs } from "@/shared/types";
import { SystemPerformancePopover } from "./SystemPerformancePopover";

const GB = 1024 ** 3;

function sampleSpecs(overrides: Partial<SystemSpecs> = {}): SystemSpecs {
  return {
    cpu_name: "AMD Ryzen 9 7950X",
    cpu_cores: 32,
    cpu_load_percent: 28,
    cpu_temperature_celsius: 56,
    cpu_power_watts: 88,
    memory_total_bytes: 64 * GB,
    memory_used_bytes: 24 * GB,
    gpu_name: "NVIDIA GeForce RTX 4090",
    gpu_memory_bytes: 24 * GB,
    gpu_memory_used_bytes: 11 * GB,
    gpu_load_percent: 42,
    gpu_temperature_celsius: 61,
    gpu_power_watts: 215,
    gpu_power_limit_watts: 450,
    gpu_fan_percent: 38,
    gpu_available: true,
    ...overrides,
  };
}

describe("SystemPerformancePopover", () => {
  it("shows graphics and system hardware tiles with live telemetry and meters", () => {
    render(
      <SystemPerformancePopover specs={sampleSpecs()} onOpenPerformance={vi.fn<() => void>()} />,
    );

    const graphics = screen.getByRole("region", { name: "Graphics" });
    expect(
      within(graphics).getByRole("heading", { name: "NVIDIA GeForce RTX 4090" }),
    ).toBeVisible();
    expect(within(graphics).queryByText(/Fan/i)).not.toBeInTheDocument();

    const gpu = within(graphics).getByRole("group", { name: "GPU" });
    expect(gpu).toHaveTextContent("42%");
    expect(gpu).toHaveTextContent("61°C");
    expect(gpu).toHaveTextContent("215 / 450 W");
    expect(within(gpu).getByRole("meter", { name: "GPU load" })).toHaveAttribute(
      "aria-valuenow",
      "42",
    );

    const vram = within(graphics).getByRole("group", { name: "VRAM" });
    expect(vram).toHaveTextContent("46%");
    expect(vram).toHaveTextContent("11 / 24 GB");
    expect(within(vram).getByRole("meter", { name: "VRAM usage" })).toHaveAttribute(
      "aria-valuenow",
      "46",
    );

    const system = screen.getByRole("region", { name: "Processor and memory" });
    expect(within(system).getByRole("heading", { name: "AMD Ryzen 9 7950X" })).toBeVisible();

    const cpu = within(system).getByRole("group", { name: "CPU" });
    expect(cpu).toHaveTextContent("28%");
    expect(cpu).toHaveTextContent("56°C");
    expect(cpu).toHaveTextContent("88 W");
    expect(within(cpu).getByRole("meter", { name: "CPU load" })).toHaveAttribute(
      "aria-valuenow",
      "28",
    );

    const ram = within(system).getByRole("group", { name: "RAM" });
    expect(ram).toHaveTextContent("38%");
    expect(ram).toHaveTextContent("24 / 64 GB");
    expect(within(ram).getByRole("meter", { name: "RAM usage" })).toHaveAttribute(
      "aria-valuenow",
      "38",
    );
  });

  it("applies warning and danger modifiers on tiles and sensor readings", () => {
    render(
      <SystemPerformancePopover
        specs={sampleSpecs({
          gpu_load_percent: 96,
          gpu_memory_used_bytes: 22 * GB,
          gpu_temperature_celsius: 83,
          gpu_power_watts: 418,
          cpu_load_percent: 82,
          cpu_temperature_celsius: 96,
          memory_used_bytes: 59 * GB,
        })}
        onOpenPerformance={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByRole("group", { name: "GPU" })).toHaveClass("status-sys__tile--danger");
    expect(screen.getByRole("group", { name: "VRAM" })).toHaveClass("status-sys__tile--danger");
    expect(screen.getByRole("group", { name: "CPU" })).toHaveClass("status-sys__tile--warning");
    expect(screen.getByRole("group", { name: "RAM" })).toHaveClass("status-sys__tile--danger");

    expect(screen.getByText("83°C").closest(".status-sys__reading")).toHaveClass(
      "status-sys__reading--warning",
    );
    expect(screen.getByText("96°C").closest(".status-sys__reading")).toHaveClass(
      "status-sys__reading--danger",
    );
    expect(screen.getByText(/418/).closest(".status-sys__reading")).toHaveClass(
      "status-sys__reading--danger",
    );
  });

  it("omits graphics when no GPU is available and falls back to thread count without CPU sensors", () => {
    render(
      <SystemPerformancePopover
        specs={sampleSpecs({
          cpu_name: "Apple M3 Max",
          cpu_cores: 16,
          cpu_load_percent: null,
          cpu_temperature_celsius: null,
          cpu_power_watts: null,
          gpu_available: false,
          gpu_name: null,
          gpu_load_percent: null,
          gpu_memory_bytes: null,
          gpu_memory_used_bytes: null,
          gpu_temperature_celsius: null,
          gpu_power_watts: null,
          gpu_power_limit_watts: null,
          gpu_fan_percent: null,
        })}
        onOpenPerformance={vi.fn<() => void>()}
      />,
    );

    expect(screen.queryByRole("region", { name: "Graphics" })).not.toBeInTheDocument();

    const cpu = screen.getByRole("group", { name: "CPU" });
    expect(cpu).toHaveTextContent("Unavailable");
    expect(cpu).toHaveTextContent("16 threads");
    expect(within(cpu).queryByRole("meter")).not.toBeInTheDocument();
  });

  it("calls onOpenPerformance from the All details footer button", async () => {
    const user = userEvent.setup();
    const onOpenPerformance = vi.fn<() => void>();
    render(
      <SystemPerformancePopover specs={sampleSpecs()} onOpenPerformance={onOpenPerformance} />,
    );

    await user.click(screen.getByRole("button", { name: "All details" }));
    expect(onOpenPerformance).toHaveBeenCalledTimes(1);
  });
});
