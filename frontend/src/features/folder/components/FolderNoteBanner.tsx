import { useState } from "react";
import { FolderNoteDialog } from "@/features/folder/components/FolderNoteDialog";
import { useSaveFolderNote } from "@/features/folder/hooks/useSaveFolderNote";
import { formatApiError } from "@/shared/api/http";
import { iconStickyNote, iconTrash2 } from "@/shared/icons";
import { useNotify } from "@/shared/notifications/notifications";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";

interface FolderNoteBannerProps {
  folderPath: string;
  note: string;
}

/** Single-line quiet folder note inside the gallery head; click edits, hover reveals delete. */
export function FolderNoteBanner({ folderPath, note }: FolderNoteBannerProps) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const save = useSaveFolderNote();
  const notify = useNotify();

  const remove = () =>
    save.mutate(
      { path: folderPath, text: "" },
      {
        onSuccess: () => setConfirming(false),
        onError: (error) => {
          setConfirming(false);
          notify({ variant: "danger", message: formatApiError(error) });
        },
      },
    );

  return (
    <aside className="folder-note" aria-label="Folder note">
      <Tooltip content="Edit note">
        <button type="button" className="folder-note__trigger" onClick={() => setEditing(true)}>
          <Icon icon={iconStickyNote} className="folder-note__icon" />
          <span className="folder-note__text">{note}</span>
        </button>
      </Tooltip>
      <IconButton
        icon={iconTrash2}
        label="Delete note"
        size="2xs"
        variant="ghost"
        tone="danger"
        className="folder-note__delete"
        onClick={() => setConfirming(true)}
      />
      {editing && (
        <FolderNoteDialog
          key={folderPath}
          folderPath={folderPath}
          initialText={note}
          onClose={() => setEditing(false)}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title="Delete this note?"
          description="The note is removed from this folder. This cannot be undone."
          confirmLabel="Delete note"
          confirmVariant="danger"
          busy={save.isPending}
          onConfirm={remove}
          onCancel={() => setConfirming(false)}
        />
      )}
    </aside>
  );
}
