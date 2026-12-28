import { useState } from "react";
import { TrashNote } from "@/entities/folder/ui/TrashNote";
import { parentFolderPath } from "@/shared/lib/folderPath";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { iconFile } from "@/shared/icons";
import { formatCount } from "@/shared/lib/format";
import { trashName } from "@/shared/lib/platform";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { Icon } from "@/shared/ui/Icon";

const MAX_PICTURES = 4;

function Picture({ path }: { path: string }) {
  const [failed, setFailed] = useState(false);
  // Audio and models have no picture, which the server says by refusing one.
  if (failed) return <Icon icon={iconFile} />;
  return <img src={optionalThumbnailUrl(path, 240)} alt="" onError={() => setFailed(true)} />;
}

interface DeleteFilesDialogProps {
  paths: readonly string[];
  /** Names the one file the dialog is about. */
  fileName?: string;
  /** What else depends on the files, said first. */
  note?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asked before files are deleted, with a look at the first of them. */
export function DeleteFilesDialog({
  paths,
  fileName,
  note,
  busy = false,
  onConfirm,
  onCancel,
}: DeleteFilesDialogProps) {
  const one = paths.length === 1;
  return (
    <ConfirmDialog
      title={`Delete ${formatCount(paths.length)} ${one ? "file" : "files"}?`}
      subtitle={fileName}
      lead={
        <div className="delete-files" aria-hidden="true">
          {paths.slice(0, MAX_PICTURES).map((path) => (
            <span key={path} className="delete-files__picture">
              <Picture path={path} />
            </span>
          ))}
        </div>
      }
      description={
        <>
          {note && <strong className="delete-files__note">{note}</strong>}
          Captions, findings and kept originals go with {one ? "it" : "them"}.{" "}
          <TrashNote folders={paths.map((path) => parentFolderPath(path))}>
            You can undo this, or restore the {one ? "file" : "files"} from the {trashName()}.
          </TrashNote>
        </>
      }
      confirmLabel={busy ? "Deleting..." : "Delete"}
      confirmVariant="danger"
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
