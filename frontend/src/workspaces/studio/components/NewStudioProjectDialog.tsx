import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLiveComfyPresets } from "@/entities/comfy/useComfyPresets";
import { loadableKind } from "@/entities/asset/model/loadableKind";
import { galleryThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import { MediaPreview } from "@/entities/asset/ui/MediaPreview";
import { saveStudioProject } from "@/entities/project/api/studioProjects";
import { STUDIO_PROJECTS_QUERY_KEY } from "@/entities/project/useStudioProjectList";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { formatApiError } from "@/shared/api/http";
import { MAX_STUDIO_REFERENCES, STUDIO_PROJECT_UNTITLED_NAME } from "@/shared/constants";
import { iconNetwork } from "@/shared/icons";
import { folderLeafName } from "@/shared/lib/folderPath";
import type { GalleryItem } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Dialog, DialogActions } from "@/shared/ui/Dialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Field, TextInput } from "@/shared/ui/Field";
import { Select } from "@/shared/ui/Select";
import { newStory } from "@/workspaces/studio/lib/newStory";
import { studioPresets } from "@/workspaces/studio/lib/presets";

/** A folder this full is rather a dataset, whose files are no references to start with. */
const FEW_FILES = 20;
const SHOWN_FILES = 14;

interface NewStudioProjectDialogProps {
  folder: string;
  /** The folder's media. */
  items: readonly GalleryItem[];
  onCreated: (path: string) => void;
  onClose: () => void;
}

/** Asks what a story is called, what renders it, and whether it starts with the folder's files. */
export function NewStudioProjectDialog({
  folder,
  items,
  onCreated,
  onClose,
}: NewStudioProjectDialogProps) {
  useLiveComfyPresets();
  const queryClient = useQueryClient();
  const query = useQuery(comfyPresetsQueryOptions());
  const presets = studioPresets(query.data?.presets ?? []);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(STUDIO_PROJECT_UNTITLED_NAME);
  const [chosen, setChosen] = useState<string | null>(null);
  const files = items.filter(({ file }) => loadableKind(file.media_type) !== null);
  const [withFiles, setWithFiles] = useState(files.length <= FEW_FILES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preset = presets.find((entry) => entry.name === chosen) ?? presets.at(0);
  const canTakeFiles = files.length > 0 && files.length <= MAX_STUDIO_REFERENCES;

  const create = async () => {
    if (!preset) return;
    setBusy(true);
    setError(null);
    try {
      const story = newStory({
        name: name.trim(),
        preset,
        files: canTakeFiles && withFiles ? files : [],
      });
      const { path } = await saveStudioProject(folder, null, null, story);
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_QUERY_KEY });
      onClose();
      onCreated(path);
    } catch (caught) {
      setError(formatApiError(caught));
      setBusy(false);
    }
  };

  const actions = (
    <DialogActions
      confirmLabel="Create"
      busyLabel="Creating..."
      cancelLabel="Close"
      onCancel={onClose}
    />
  );
  return (
    <Dialog
      title="New Studio project"
      description="A story of many prompts that share references and settings."
      panelClassName="studio-new-dialog"
      onClose={onClose}
      busy={busy}
      confirmDisabled={!name.trim() || !preset}
      onConfirm={() => void create()}
      initialFocusRef={nameRef}
      footer={actions}
    >
      {query.isSuccess && presets.length === 0 ? (
        <EmptyState
          size="sm"
          icon={iconNetwork}
          title="No workflow to write for yet"
          description={
            query.data.presets.length > 0
              ? "None of your presets takes a prompt. Title its text node DataForge Prompt and export it again."
              : "Export a ComfyUI workflow in API format into the comfy_workflows folder."
          }
        />
      ) : (
        <div className="studio-new-dialog__form">
          <Field label="Name">
            {(control) => (
              <TextInput
                {...control}
                ref={nameRef}
                value={name}
                maxLength={120}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <Field
            label="ComfyUI workflow"
            hint={
              presets.length < (query.data?.presets.length ?? 0)
                ? "Renders the prompts. Presets that take no prompt are left out."
                : "Renders the prompts. You can change it later."
            }
            error={query.isError ? formatApiError(query.error) : undefined}
          >
            {(control) => (
              <Select
                {...control}
                value={preset?.name ?? ""}
                disabled={!preset}
                onChange={(event) => setChosen(event.currentTarget.value)}
              >
                {!preset && <option value="">Loading workflows...</option>}
                {presets.map((entry) => (
                  <option key={entry.name} value={entry.name}>
                    {entry.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {canTakeFiles && (
            <div className="studio-new-dialog__files">
              <Checkbox
                label={
                  files.length === 1
                    ? `Start with the file of ${folderLeafName(folder)} as a reference`
                    : `Start with the ${files.length} files of ${folderLeafName(folder)} as references`
                }
                checked={withFiles}
                onChange={setWithFiles}
              />
              <div
                className="studio-new-dialog__pictures"
                data-off={withFiles ? undefined : ""}
                aria-hidden="true"
              >
                {files.slice(0, SHOWN_FILES).map(({ file }) => (
                  <span key={file.path} className="reference-picture">
                    <MediaPreview
                      kind={loadableKind(file.media_type) ?? "image"}
                      src={galleryThumbnailPreviewUrl(file.path, file.modified_at, file.size)}
                    />
                  </span>
                ))}
                {files.length > SHOWN_FILES && <small>+{files.length - SHOWN_FILES}</small>}
              </div>
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="dialog__error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
