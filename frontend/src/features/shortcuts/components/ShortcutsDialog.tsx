import { useId } from "react";
import { SHORTCUT_LIST, type ShortcutListGroup } from "@/features/shortcuts/lib/shortcutList";
import { Dialog } from "@/shared/ui/Dialog";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";

function Group({ title, rows }: ShortcutListGroup) {
  const titleId = useId();
  return (
    <section className="shortcuts-dialog__group" aria-labelledby={titleId}>
      <h3 id={titleId} className="shortcuts-dialog__title">
        {title}
      </h3>
      <dl className="shortcuts-dialog__list">
        {rows.map((row) => (
          <div key={row.label} className="shortcuts-dialog__row">
            <dt>{row.label}</dt>
            <dd>
              <ShortcutKeys shortcut={row} announce />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Every key of the app, by the place it works in. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" panelClassName="shortcuts-dialog" onClose={onClose}>
      <div className="shortcuts-dialog__groups">
        {SHORTCUT_LIST.map((group) => (
          <Group key={group.title} {...group} />
        ))}
      </div>
    </Dialog>
  );
}
