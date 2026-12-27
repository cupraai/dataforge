import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconChevronDown } from "@/shared/icons";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuGroup, MenuItem } from "@/shared/ui/Menu";
import type { ProbeState } from "./ConnectionStatus";

interface ModelMenuProps {
  value: string;
  probe: ProbeState | undefined;
  /** Asks the server for its models. */
  onAsk: () => void;
  onPick: (model: string) => void;
}

function noteFor(probe: ProbeState | undefined): string {
  if (!probe || probe.status === "testing") return "Asking the server...";
  if (probe.status === "done" && probe.result.reachable) return "On the server now";
  return "The server does not answer";
}

/** The models the server offers, to pick one instead of typing its name. */
export function ModelMenu({ value, probe, onAsk, onPick }: ModelMenuProps) {
  const menu = usePopupMenu();
  const models = probe?.status === "done" ? probe.result.models : [];

  return (
    <div ref={menu.rootRef}>
      <IconButton
        icon={iconChevronDown}
        label="Models on the server"
        variant="ghost"
        {...menu.triggerProps}
        onClick={() => {
          if (!menu.open && models.length === 0) onAsk();
          menu.triggerProps.onClick();
        }}
      />
      <Menu menu={menu} label="Models on the server" placement="bottom-end">
        <MenuGroup label={noteFor(probe)}>
          {models.map((model) => (
            <MenuItem
              key={model}
              kind="radio"
              checked={model === value}
              label={model}
              onSelect={() => {
                menu.close();
                onPick(model);
              }}
            />
          ))}
        </MenuGroup>
      </Menu>
    </div>
  );
}
