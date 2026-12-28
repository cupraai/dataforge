import { iconCircleAlert, iconCircleCheck } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { ServiceProbeResponse } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";

export type ProbeState =
  | { status: "testing" }
  | { status: "done"; result: ServiceProbeResponse }
  | { status: "failed"; message: string };

function describe(state: Exclude<ProbeState, { status: "testing" }>): {
  tone: "ok" | "bad";
  text: string;
} {
  if (state.status === "failed") return { tone: "bad", text: state.message };
  const { reachable, detail, models } = state.result;
  if (!reachable) return { tone: "bad", text: `Not reachable: ${detail ?? "no answer"}` };
  if (models.length === 0) return { tone: "ok", text: "Connected." };
  const count = `${models.length} ${models.length === 1 ? "model" : "models"}`;
  return { tone: "ok", text: `Connected. ${count} available.` };
}

/** The result of a connection test, beside its button. */
export function ConnectionStatus({ state }: { state: ProbeState | undefined }) {
  if (!state || state.status === "testing") return null;
  const { tone, text } = describe(state);

  return (
    <p className={classNames("connection-status", `connection-status--${tone}`)} role="status">
      <Icon icon={tone === "ok" ? iconCircleCheck : iconCircleAlert} />
      {text}
    </p>
  );
}
