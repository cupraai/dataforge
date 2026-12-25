import { useId } from "react";
import { SHORTCUT_LIST, type ShortcutListGroup } from "@/features/shortcuts/lib/shortcutList";
import { classNames } from "@/shared/lib/classNames";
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

/** Every key of the app, or of one place in it, by what it is for. */
export function ShortcutsDialog({
  title = "Keyboard shortcuts",
  groups = SHORTCUT_LIST,
  onClose,
}: {
  title?: string;
  groups?: readonly ShortcutListGroup[];
  onClose: () => void;
}) {
  return (
    <Dialog
      title={title}
      panelClassName={classNames(
        "shortcuts-dialog",
        groups !== SHORTCUT_LIST && "shortcuts-dialog--place",
      )}
      onClose={onClose}
    >
      <div className="shortcuts-dialog__groups">
        {groups.map((group) => (
          <Group key={group.title} {...group} />
        ))}
      </div>
    </Dialog>
  );
}
